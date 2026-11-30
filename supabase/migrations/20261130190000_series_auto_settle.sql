-- Series auto settle: an admin picks the time a round settles, confirms and
-- announces itself, from /admin/series → Results.
--
-- Applies after 20261130170000_series_prize_delivery.sql. It changes nothing
-- about how a round is settled: at the chosen time it calls the same three
-- functions the Results tab calls (admin_series_settle, admin_series_confirm,
-- admin_series_announce), as the admin who picked the time, so the admin check,
-- the draw and the "confirm before announcing" rule all still apply.
--
--   1. series_auto_settle: one row per round, the time and what happened.
--      Admins read it; only the functions below write it.
--   2. admin_series_auto_settle(slug, at): set or change the time (London time
--      is converted by the page), or clear it with at = null. The time has to
--      be after the round ends and not in the past, the round's winners can't
--      already be announced, and results drawn by hand have to be confirmed
--      first (then the time only announces them).
--   3. _series_auto_settle_run(): cron every minute. For each round whose time
--      has come (and that has ended):
--        - winners already announced          → skipped
--        - results drawn but not confirmed    → held (an admin is checking
--          them; confirm by hand and pick a time again, or announce by hand)
--        - results confirmed, not announced   → announced → done
--        - no results yet                     → settle; if a place or a named
--          prize is tied, stop there (held, results left provisional for an
--          admin to decide); otherwise confirm and announce → done
--      Any error → failed, with the message. Each run goes in admin_audit_log
--      under the admin who picked the time.
--
-- Every DELETE and UPDATE has a WHERE (safeupdate, see
-- 20261130130000_series_settle_safeupdate).

create table if not exists public.series_auto_settle (
  round_id uuid primary key references public.series_rounds(id) on delete cascade,
  run_at   timestamptz not null,
  status   text not null default 'scheduled'
           check (status in ('scheduled', 'done', 'held', 'skipped', 'failed')),
  note     text,
  set_by   uuid not null references auth.users(id) on delete cascade,
  set_at   timestamptz not null default now(),
  ran_at   timestamptz,
  result   jsonb
);

alter table public.series_auto_settle enable row level security;
drop policy if exists series_auto_settle_admin_read on public.series_auto_settle;
create policy series_auto_settle_admin_read on public.series_auto_settle
  for select to authenticated using (public.is_admin());
revoke all on table public.series_auto_settle from anon;
revoke insert, update, delete, truncate, references, trigger on table public.series_auto_settle from authenticated;

-- ── Set, change or clear the time ───────────────────────────────────────────
create or replace function public.admin_series_auto_settle(p_slug text, p_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_round public.series_rounds;
  v_row   public.series_auto_settle;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    raise exception 'no round called %', p_slug using errcode = 'P0001';
  end if;

  if p_at is null then
    -- Clear it. A finished run stays on the record.
    delete from public.series_auto_settle where round_id = v_round.id and status <> 'done';
    return null;
  end if;

  if p_at < v_round.ends_at then
    raise exception 'pick a time after the round ends (%)', to_char(v_round.ends_at at time zone 'Europe/London', 'DD Mon HH24:MI') using errcode = 'P0001';
  end if;
  if p_at < now() - interval '2 minutes' then
    raise exception 'that time has passed: pick one from now on' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.series_results
              where round_id = v_round.id and status = 'confirmed' and announced_at is not null) then
    raise exception 'the winners are already announced' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.series_results where round_id = v_round.id and status = 'provisional') then
    raise exception 'confirm the results first: then the time only announces them' using errcode = 'P0001';
  end if;

  insert into public.series_auto_settle as a (round_id, run_at, status, note, set_by, set_at, ran_at, result)
  values (v_round.id, p_at, 'scheduled', null, v_uid, now(), null, null)
  on conflict (round_id) do update
    set run_at = excluded.run_at, status = 'scheduled', note = null,
        set_by = excluded.set_by, set_at = now(), ran_at = null, result = null
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

-- ── The cron ────────────────────────────────────────────────────────────────
create or replace function public._series_auto_settle_run()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  j        record;
  v_n      int := 0;
  v_prov   int;
  v_conf   int;
  v_ann    int;
  v_settle jsonb;
  v_tied   text;
  v_count  int;
  v_status text;
  v_note   text;
  v_result jsonb;
begin
  for j in
    select a.round_id, a.set_by, r.slug
      from public.series_auto_settle a
      join public.series_rounds r on r.id = a.round_id
     where a.status = 'scheduled' and a.run_at <= now() and r.ends_at <= now()
     order by a.run_at
       for update of a skip locked
  loop
    v_n := v_n + 1;
    v_settle := null; v_result := null;
    begin
      -- Act as the admin who picked the time: the three functions check
      -- is_admin() against auth.uid(). Local to this transaction.
      perform set_config('request.jwt.claim.sub', j.set_by::text, true);
      perform set_config('request.jwt.claims', jsonb_build_object('sub', j.set_by, 'role', 'authenticated')::text, true);

      select count(*) filter (where status = 'provisional'),
             count(*) filter (where status = 'confirmed' and announced_at is null),
             count(*) filter (where status = 'confirmed' and announced_at is not null)
        into v_prov, v_conf, v_ann
        from public.series_results where round_id = j.round_id;

      if v_ann > 0 then
        v_status := 'skipped'; v_note := 'already announced';
      elsif v_prov > 0 then
        v_status := 'held';
        v_note := 'results were drawn by hand and aren’t confirmed: check them, then confirm and announce';
      elsif v_conf > 0 then
        v_count := public.admin_series_announce(j.slug, true);
        v_status := 'done'; v_note := format('announced the %s confirmed results', v_count);
        v_result := jsonb_build_object('announced', v_count);
      else
        v_settle := public.admin_series_settle(j.slug, false, false);
        select string_agg(x, ', ') into v_tied from (
          select case when (e->>'place')::int = 1 then '1st' when (e->>'place')::int = 2 then '2nd'
                      when (e->>'place')::int = 3 then '3rd' else (e->>'place') || 'th' end as x
            from jsonb_array_elements(coalesce(v_settle->'places', '[]'::jsonb)) e
           where (e->>'tied')::boolean
          union all
          select e->>'kind' from jsonb_array_elements(coalesce(v_settle->'prizes', '[]'::jsonb)) e
           where (e->>'tied')::boolean
        ) t;
        if v_tied is not null then
          v_status := 'held';
          v_note := format('drawn, but tied at %s: decide it, then confirm and announce', v_tied);
          v_result := jsonb_build_object('drawn', v_settle->'results', 'tied', v_tied);
        else
          v_count := public.admin_series_confirm(j.slug);
          v_result := jsonb_build_object('drawn', v_settle->'results', 'confirmed', v_count,
                                         'announced', public.admin_series_announce(j.slug, true));
          v_status := 'done'; v_note := format('settled, confirmed and announced %s results', v_count);
        end if;
      end if;

      perform set_config('request.jwt.claim.sub', '', true);
      perform set_config('request.jwt.claims', '', true);
    exception when others then
      -- Everything this run did is rolled back with the block.
      v_status := 'failed'; v_note := sqlerrm; v_result := null;
    end;

    update public.series_auto_settle
       set status = v_status, note = v_note, ran_at = now(), result = v_result
     where round_id = j.round_id;
    insert into public.admin_audit_log (admin_id, action, target_type, target_id, metadata)
    values (j.set_by, 'series_auto_settle', 'series_round', j.round_id::text,
            jsonb_build_object('round', j.slug, 'status', v_status, 'note', v_note, 'result', v_result));
  end loop;
  return v_n;
end;
$$;

revoke all on function public._series_auto_settle_run() from public, anon, authenticated;
grant execute on function public._series_auto_settle_run() to service_role;
revoke all on function public.admin_series_auto_settle(text, timestamptz) from public, anon;
grant execute on function public.admin_series_auto_settle(text, timestamptz) to authenticated;

select cron.unschedule('series-auto-settle') where exists (select 1 from cron.job where jobname = 'series-auto-settle');
select cron.schedule('series-auto-settle', '* * * * *', $cron$ select public._series_auto_settle_run() $cron$);
