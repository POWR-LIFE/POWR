-- Series pacer adjustments: an admin moves a pacer's points or place by hand.
--
-- Builds on 20261129120000_series_adjustments.sql (members). Pacers aren't
-- accounts, so a pacer adjustment carries pacer_id instead of user_id, and it
-- works on the board only: pacers are never in the Draw, a title or a result.
--
-- The rule from 20261022120000 stands: a pacer always sits under the real #3
-- (the "ceiling", ref − 1 in _series_field), so places 1–3 on the board are
-- always members. An adjustment goes on top of the pacer's planned points and
-- their own cap, then the ceiling applies; never below 0.
--
--   1. series_adjustments: user_id optional, + pacer_id; exactly one of the
--      two. Pacer rows carry no activity and never count as a Draw day.
--   2. _series_day_points: members' adjustments only (user_id not null).
--   3. _series_field: + pacer adjustments, under the ceiling.
--   4. _series_pacer_base(round, pacer): a pacer's planned points under their
--      cap, their adjustments and the ceiling, the same sums as _series_field,
--      so "move to a place" can work out exactly what to add.
--   5. admin_series_board: `adjusted` on pacer rows too.
--   6. _series_admin_standing: pacers too.
--   7. admin_series_adjust_pacer (new), admin_series_remove_adjustment and
--      admin_series_adjustments (pacer-aware), admin_series_pacer (new: the
--      panel's data), admin_series_points_for_place (pacer-aware; board places
--      only, never above the ceiling).
--
-- Error messages avoid ": " (the admin's rpcError strips up to the first one).

-- ── 1. The table ─────────────────────────────────────────────────────────────

alter table public.series_adjustments alter column user_id drop not null;
alter table public.series_adjustments
  add column if not exists pacer_id uuid references public.series_pacers(id) on delete cascade;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'series_adjustments_one_target') then
    alter table public.series_adjustments
      add constraint series_adjustments_one_target check (num_nonnulls(user_id, pacer_id) = 1);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'series_adjustments_pacer_plain') then
    alter table public.series_adjustments
      add constraint series_adjustments_pacer_plain check (pacer_id is null or (activity is null and not counts_day));
  end if;
end;
$$;

create index if not exists series_adjustments_round_pacer_idx
  on public.series_adjustments (round_id, pacer_id) where removed_at is null and pacer_id is not null;

comment on table public.series_adjustments is
  'An admin''s correction to a member''s (user_id) or a pacer''s (pacer_id) Series points on one day of a round (20261129120000, 20261130120000). Board only; never the wallet. Removed rows stay, with removed_at.';

-- ── 2. Day points: members' adjustments only ────────────────────────────────

create or replace function public._series_day_points(p_round uuid)
returns table (user_id uuid, day integer, pts integer, paid boolean)
language sql
stable
security definer
set search_path = public
as $$
  with r as (
    select (starts_at at time zone 'Europe/London')::date as day1,
           (ends_at at time zone 'Europe/London')::date as day_end
      from public.series_rounds where id = p_round
  ),
  sess as (
    select s.user_id, s.day,
           coalesce(sum(s.spts) filter (where s.counts), 0)::int as pts,
           bool_or(s.pts > 0) as paid
      from public._series_scored(p_round) s
     group by s.user_id, s.day
  ),
  adj as (
    select a.user_id, a.day, sum(a.points)::int as pts,
           bool_or(a.counts_day and a.points > 0) as paid
      from public.series_adjustments a
      cross join r
     where a.round_id = p_round and a.removed_at is null and a.user_id is not null
       and a.day >= r.day1 and a.day < r.day_end
     group by a.user_id, a.day
  )
  select x.user_id, (x.day - r.day1 + 1)::int, sum(x.pts)::int, bool_or(x.paid)
    from (select * from sess union all select * from adj) x
    cross join r
   where not exists (select 1 from public.series_exclusions e
                      where e.user_id = x.user_id and (e.round_id is null or e.round_id = p_round))
   group by x.user_id, x.day, r.day1;
$$;

-- ── 3. The field: pacer adjustments, under the ceiling ──────────────────────

-- Restated from the live definition on 2026-11-30; adds padj and the
-- adjustment in capped. With no pacer adjustments every value is unchanged.
create or replace function public._series_field(p_round uuid)
returns table (user_id uuid, pacer boolean, listed boolean, points integer, points_mid integer, today integer, days integer[])
language sql
stable
security definer
set search_path = public
as $$
  with r as (
    select (sr.starts_at at time zone 'Europe/London')::date as day1
      from public.series_rounds sr where sr.id = p_round
  ),
  clock as (
    select (now() at time zone 'Europe/London')::date as d,
           (extract(hour from now() at time zone 'Europe/London') * 60
            + extract(minute from now() at time zone 'Europe/London'))::int as mins
  ),
  people as materialized (
    select * from public._series_points(p_round)
  ),
  -- The real leader and the real #3, now and at midnight.
  top as (
    select coalesce((select x.points from people x where x.listed order by x.points desc limit 1), 0) as p1,
           coalesce((select x.points from people x where x.listed order by x.points desc offset 2 limit 1), 0) as p3,
           coalesce((select x.points_mid from people x where x.listed order by x.points_mid desc limit 1), 0) as m1,
           coalesce((select x.points_mid from people x where x.listed order by x.points_mid desc offset 2 limit 1), 0) as m3
  ),
  -- What a pacer stays under: the real #3, or on a quiet start the real leader
  -- less one up to 20 (see the header). Never above the real leader.
  ref as (
    select greatest(top.p3, least(20, top.p1 - 1)) as pts,
           greatest(top.m3, least(20, top.m1 - 1)) as mid
      from top
  ),
  seats as (
    select greatest(0, public._series_board_size(p_round, now())
                       - (select count(*) from people x where x.listed))::int as k
  ),
  -- Seats go to the fastest pacers still on (the slowest retire first).
  seated as (
    select x.id, x.cap
      from (select pc.id, pc.cap, row_number() over (order by pc.retire_order desc) as n
              from public.series_pacers pc
             where not pc.disabled
               -- Never alongside a member of the same name.
               and not exists (select 1 from public.profiles p where lower(trim(p.display_name)) = lower(pc.name))) x, seats
     where x.n <= seats.k
  ),
  run as (
    select s.id, s.cap,
           coalesce(sum(pd.pts) filter (where r.day1 + pd.day - 1 < clock.d
                                           or (r.day1 + pd.day - 1 = clock.d and pd.at_min <= clock.mins)), 0)::int as pts,
           coalesce(sum(pd.pts) filter (where r.day1 + pd.day - 1 < clock.d), 0)::int as mid
      from seated s
      cross join r
      cross join clock
      left join public.series_pacer_days pd on pd.round_id = p_round and pd.pacer_id = s.id
     group by s.id, s.cap
  ),
  -- An admin's pacer adjustments (20261130120000); days before today count at midnight too.
  padj as (
    select a.pacer_id as id, sum(a.points)::int as pts,
           coalesce(sum(a.points) filter (where a.day < clock.d), 0)::int as mid
      from public.series_adjustments a
      cross join clock
     where a.round_id = p_round and a.pacer_id is not null and a.removed_at is null
     group by a.pacer_id, clock.d
  ),
  -- The plan under the pacer's own cap, plus any adjustment, then always under
  -- the real #3 and never below 0.
  capped as (
    select run.id,
           greatest(0, least(least(run.pts, greatest(0, least(floor(ref.pts * run.cap)::int, ref.pts - 1)))
                             + coalesce(pa.pts, 0), ref.pts - 1)) as pts,
           greatest(0, least(least(run.mid, greatest(0, least(floor(ref.mid * run.cap)::int, ref.mid - 1)))
                             + coalesce(pa.mid, 0), ref.mid - 1)) as mid
      from run
      cross join ref
      left join padj pa on pa.id = run.id
  )
  select x.user_id, false, x.listed, x.points, x.points_mid, x.today, x.days from people x
  union all
  select c.id, true, true, c.pts, c.mid, greatest(0, c.pts - c.mid), '{}'::int[] from capped c;
$$;

-- ── 4. One pacer's sums ─────────────────────────────────────────────────────

-- The same sums as _series_field for one pacer (keep the two in step):
-- planned = their plan so far, base = that under their own cap, adjusted =
-- their admin adjustments, ceiling = the real #3 less one. On the board they
-- show greatest(0, least(base + adjusted, ceiling)).
create or replace function public._series_pacer_base(p_round uuid, p_pacer uuid)
returns table (planned integer, base integer, adjusted integer, ceiling integer)
language sql
stable
security definer
set search_path = public
as $$
  with r as (
    select (sr.starts_at at time zone 'Europe/London')::date as day1
      from public.series_rounds sr where sr.id = p_round
  ),
  clock as (
    select (now() at time zone 'Europe/London')::date as d,
           (extract(hour from now() at time zone 'Europe/London') * 60
            + extract(minute from now() at time zone 'Europe/London'))::int as mins
  ),
  people as materialized (
    select * from public._series_points(p_round)
  ),
  top as (
    select coalesce((select x.points from people x where x.listed order by x.points desc limit 1), 0) as p1,
           coalesce((select x.points from people x where x.listed order by x.points desc offset 2 limit 1), 0) as p3
  ),
  ref as (
    select greatest(top.p3, least(20, top.p1 - 1)) as pts from top
  ),
  run as (
    select pc.cap,
           coalesce((select sum(pd.pts) from public.series_pacer_days pd, r, clock
                      where pd.round_id = p_round and pd.pacer_id = pc.id
                        and (r.day1 + pd.day - 1 < clock.d
                             or (r.day1 + pd.day - 1 = clock.d and pd.at_min <= clock.mins))), 0)::int as pts
      from public.series_pacers pc where pc.id = p_pacer
  )
  select run.pts,
         least(run.pts, greatest(0, least(floor(ref.pts * run.cap)::int, ref.pts - 1))),
         coalesce((select sum(a.points) from public.series_adjustments a
                    where a.round_id = p_round and a.pacer_id = p_pacer and a.removed_at is null), 0)::int,
         ref.pts - 1
    from run, ref;
$$;

revoke all on function public._series_pacer_base(uuid, uuid) from public, anon, authenticated;

-- ── 5. The admin board: pacer adjustments too ───────────────────────────────

create or replace function public.admin_series_board(
  p_slug text, p_offset integer default 0, p_limit integer default 50,
  p_real_only boolean default false, p_search text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_round public.series_rounds;
  v_q     text := nullif(lower(trim(coalesce(p_search, ''))), '');
  v_out   jsonb;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    return null;
  end if;

  with f as materialized (
    select * from public._series_field(v_round.id) where listed
  ),
  ranked as (
    select f.*,
           row_number() over (order by points desc, pacer, user_id)::int as rank,
           case when not pacer then row_number() over (partition by pacer order by points desc, user_id)::int end as real_rank
      from f
  ),
  -- A member's or a pacer's adjustments (one id column on the board).
  adj as (
    select coalesce(a.user_id, a.pacer_id) as id, sum(a.points)::int as pts, count(*)::int as n
      from public.series_adjustments a
     where a.round_id = v_round.id and a.removed_at is null
     group by coalesce(a.user_id, a.pacer_id)
  ),
  named as (
    select r.*,
           case when r.pacer then pc.name else coalesce(nullif(trim(p.display_name), ''), p.username, 'POWR member') end as name,
           p.username, p.referral_code,
           coalesce(p.flag_code, p.country_code, pc.country_code) as country,
           case when r.pacer then pc.city else mc.city end as city,
           adj.pts as adjusted, coalesce(adj.n, 0) as adjustments
      from ranked r
      left join public.profiles p on p.id = r.user_id and not r.pacer
      left join public.series_pacers pc on pc.id = r.user_id and r.pacer
      left join public._series_member_cities(v_round.id) mc on mc.user_id = r.user_id and not r.pacer
      left join adj on adj.id = r.user_id
  ),
  hits as (
    select * from named n
     where (not p_real_only or not n.pacer)
       and (v_q is null
            or lower(n.name) like '%' || v_q || '%'
            or lower(coalesce(n.username, '')) like '%' || v_q || '%'
            or lower(coalesce(n.referral_code, '')) = replace(replace(v_q, ' ', ''), '-', ''))
  )
  select jsonb_build_object(
    'round', v_round.slug,
    'total', (select count(*) from f),
    'members', (select count(*) from f where not pacer),
    'pacers', (select count(*) from f where pacer),
    'matches', (select count(*) from hits),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
              'rank', h.rank, 'real_rank', h.real_rank, 'user_id', h.user_id, 'pacer', h.pacer,
              'name', h.name, 'member_id', h.referral_code, 'country', h.country, 'city', h.city,
              'points', h.points, 'today', h.today, 'days', cardinality(h.days),
              'adjusted', h.adjusted, 'adjustments', h.adjustments) order by h.rank)
              from (select * from hits order by rank offset greatest(0, p_offset) limit least(200, greatest(1, p_limit))) h),
              '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$$;

-- ── 6. Where someone stands: members and pacers ─────────────────────────────

create or replace function public._series_admin_standing(p_round uuid, p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with f as materialized (
    select * from public._series_field(p_round) where listed or user_id = p_user
  ),
  ranked as (
    select f.*,
           row_number() over (order by points desc, pacer, user_id)::int as rank,
           case when not pacer then row_number() over (partition by pacer order by points desc, user_id)::int end as real_rank
      from f
     where f.listed
  ),
  me as (select * from f where user_id = p_user)
  select jsonb_build_object(
    'pacer', me.pacer,
    'points', me.points,
    'today', me.today,
    'days', cardinality(me.days),
    'listed', me.listed,
    'rank', (select r.rank from ranked r where r.user_id = p_user),
    'real_rank', (select r.real_rank from ranked r where r.user_id = p_user),
    'board', (select count(*) from ranked),
    'members', (select count(*) from ranked where not pacer),
    'adjusted', (select sum(a.points) from public.series_adjustments a
                  where a.round_id = p_round and (a.user_id = p_user or a.pacer_id = p_user) and a.removed_at is null)
  )
  from me;
$$;

-- ── 7. The admin functions ──────────────────────────────────────────────────

create or replace function public.admin_series_adjust_pacer(
  p_slug   text,
  p_pacer  uuid,
  p_points integer,
  p_day    date,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_round  public.series_rounds;
  v_day1   date;
  v_last   date;
  v_today  date := (now() at time zone 'Europe/London')::date;
  v_b      record;
  v_raw    int;
  v_id     uuid;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    raise exception 'no round called %', p_slug using errcode = 'P0002';
  end if;
  if now() < v_round.starts_at then
    raise exception 'the round hasn''t started, so no pacer has points yet' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.series_results where round_id = v_round.id and status = 'confirmed') then
    raise exception 'the results are confirmed, so this board is final' using errcode = 'P0001';
  end if;
  if p_points is null or p_points = 0 then
    raise exception 'enter the points to add (or a minus number to take away)' using errcode = 'P0001';
  end if;
  if abs(p_points) > 1000 then
    raise exception 'keep one adjustment within 1,000 points either way' using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'give a reason. It goes on the record with the adjustment' using errcode = 'P0001';
  end if;

  v_day1 := (v_round.starts_at at time zone 'Europe/London')::date;
  v_last := (v_round.ends_at at time zone 'Europe/London')::date - 1;
  if p_day is null or p_day < v_day1 or p_day > least(v_last, v_today) then
    raise exception 'pick a day of the round, % to %', to_char(v_day1, 'FMDy FMDD Mon'),
      to_char(least(v_last, v_today), 'FMDy FMDD Mon') using errcode = 'P0001';
  end if;

  if not exists (select 1 from public._series_field(v_round.id) f where f.pacer and f.user_id = p_pacer) then
    raise exception 'that pacer isn''t on the board right now (switched off, or their seat went to a member)' using errcode = 'P0001';
  end if;

  select * into v_b from public._series_pacer_base(v_round.id, p_pacer);
  v_raw := v_b.base + v_b.adjusted;
  if p_points > 0 then
    if v_b.ceiling < 1 then
      raise exception 'no member has enough points yet, so a pacer can''t go above 0' using errcode = 'P0001';
    end if;
    if v_raw + p_points > v_b.ceiling then
      if v_raw >= v_b.ceiling then
        raise exception 'pacers stay under the real 3rd place (% pts), and this pacer is already as high as a pacer can go',
          v_b.ceiling + 1 using errcode = 'P0001';
      end if;
      raise exception 'pacers stay under the real 3rd place (% pts), so this pacer can go up % at most',
        v_b.ceiling + 1, v_b.ceiling - v_raw using errcode = 'P0001';
    end if;
  elsif v_raw + p_points < 0 then
    raise exception 'this pacer has % pts, so take away % at most', greatest(0, v_raw), greatest(0, v_raw) using errcode = 'P0001';
  end if;

  insert into public.series_adjustments (round_id, pacer_id, day, points, activity, counts_day, reason, admin_id)
  values (v_round.id, p_pacer, p_day, p_points, null, false, btrim(p_reason), auth.uid())
  returning id into v_id;

  begin
    perform realtime.send(jsonb_build_object('at', now()), 'tick', 'series-board', false);
  exception when others then
    null;
  end;

  return coalesce(public._series_admin_standing(v_round.id, p_pacer), '{}'::jsonb)
      || jsonb_build_object('adjustment_id', v_id, 'ceiling', v_b.ceiling, 'results_drawn', false);
end;
$$;

create or replace function public.admin_series_remove_adjustment(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_adj   public.series_adjustments;
  v_dayp  int;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_adj from public.series_adjustments where id = p_id for update;
  if v_adj.id is null then
    raise exception 'no such adjustment' using errcode = 'P0002';
  end if;
  if v_adj.removed_at is not null then
    raise exception 'that adjustment was already removed' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.series_results where round_id = v_adj.round_id and status = 'confirmed') then
    raise exception 'the results are confirmed, so this board is final' using errcode = 'P0001';
  end if;
  -- A member's day never goes below 0 (the drawer skips empty days). A pacer
  -- is floored at 0 on the board, so removing one of theirs is always fine.
  if v_adj.user_id is not null then
    v_dayp := public._series_member_day(v_adj.round_id, v_adj.user_id, v_adj.day);
    if v_dayp - v_adj.points < 0 then
      raise exception 'removing it would leave % below 0 Series points on that day. Remove the take-away first',
        to_char(v_adj.day, 'FMDy FMDD Mon') using errcode = 'P0001';
    end if;
  end if;

  update public.series_adjustments
     set removed_at = now(), removed_by = auth.uid(), removed_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = p_id;

  begin
    perform realtime.send(jsonb_build_object('at', now()), 'tick', 'series-board', false);
  exception when others then
    null;
  end;

  return coalesce(public._series_admin_standing(v_adj.round_id, coalesce(v_adj.user_id, v_adj.pacer_id)), '{}'::jsonb)
      || jsonb_build_object(
           'adjustment_id', p_id,
           'results_drawn', v_adj.user_id is not null
             and exists (select 1 from public.series_results where round_id = v_adj.round_id and status = 'provisional'));
end;
$$;

-- Every adjustment in a round (removed ones too), newest first. With p_user,
-- one member's or one pacer's only. `user_id` is the member's or the pacer's id.
create or replace function public.admin_series_adjustments(p_slug text, p_user uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_round public.series_rounds;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id,
             'user_id', coalesce(a.user_id, a.pacer_id),
             'pacer', a.pacer_id is not null,
             'name', case when a.pacer_id is not null then pc.name
                          else coalesce(nullif(trim(p.display_name), ''), p.username, 'POWR member') end,
             'member_id', p.referral_code,
             'day', a.day,
             'points', a.points,
             'activity', a.activity,
             'counts_day', a.counts_day,
             'reason', a.reason,
             'by', coalesce(nullif(trim(ap.display_name), ''), ap.username),
             'created_at', a.created_at,
             'removed_at', a.removed_at,
             'removed_by', coalesce(nullif(trim(rp.display_name), ''), rp.username),
             'removed_reason', a.removed_reason
           ) order by a.created_at desc)
      from public.series_adjustments a
      left join public.profiles p on p.id = a.user_id
      left join public.series_pacers pc on pc.id = a.pacer_id
      left join public.profiles ap on ap.id = a.admin_id
      left join public.profiles rp on rp.id = a.removed_by
     where a.round_id = v_round.id
       and (p_user is null or a.user_id = p_user or a.pacer_id = p_user)
  ), '[]'::jsonb);
end;
$$;

-- One pacer in a round, for the Adjust panel: who they are, where they stand,
-- how their points are made (plan, own cap, adjustments, ceiling), their plan
-- day by day so far, and their adjustments.
create or replace function public.admin_series_pacer(p_slug text, p_pacer uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_round public.series_rounds;
  v_day1  date;
  v_b     record;
  v_out   jsonb;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    raise exception 'no round called %', p_slug using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.series_pacers where id = p_pacer) then
    raise exception 'no such pacer' using errcode = 'P0002';
  end if;
  v_day1 := (v_round.starts_at at time zone 'Europe/London')::date;
  select * into v_b from public._series_pacer_base(v_round.id, p_pacer);

  select jsonb_build_object(
    'round', v_round.slug,
    'day1', v_day1,
    'results', (select case when bool_or(status = 'confirmed') then 'confirmed'
                            when bool_or(status = 'provisional') then 'provisional' end
                  from public.series_results where round_id = v_round.id and status <> 'void'),
    'pacer', (select jsonb_build_object('id', pc.id, 'name', pc.name, 'city', pc.city, 'country', pc.country_code,
                                        'kind', pc.kind, 'habit', pc.habit, 'cap', pc.cap, 'disabled', pc.disabled)
                from public.series_pacers pc where pc.id = p_pacer),
    'standing', public._series_admin_standing(v_round.id, p_pacer),
    'sums', jsonb_build_object('planned', v_b.planned, 'base', v_b.base, 'adjusted', v_b.adjusted,
                               'ceiling', v_b.ceiling, 'raw', v_b.base + v_b.adjusted),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', v_day1 + pd.day - 1, 'n', pd.day, 'pts', pd.pts,
                                          'at_min', pd.at_min,
                                          'landed', v_day1 + pd.day - 1 < (now() at time zone 'Europe/London')::date
                                                    or pd.at_min <= (extract(hour from now() at time zone 'Europe/London') * 60
                                                                     + extract(minute from now() at time zone 'Europe/London'))::int)
                       order by pd.day)
        from public.series_pacer_days pd
       where pd.round_id = v_round.id and pd.pacer_id = p_pacer
         and v_day1 + pd.day - 1 <= (now() at time zone 'Europe/London')::date), '[]'::jsonb),
    'adjustments', public.admin_series_adjustments(p_slug, p_pacer)
  ) into v_out;
  return v_out;
end;
$$;

-- The points that put someone at a place (see 20261129120000), now for a
-- member or a pacer. At equal points the board puts members before pacers,
-- then the lower id first. p_max caps the answer (a pacer's ceiling); NULL
-- when the place has no room or is above the cap.
create or replace function public._series_place_points(
  a_pts int[], a_pacer boolean[], a_uid uuid[], p_mine int, p_user uuid, p_me_pacer boolean,
  p_now int, p_place int, p_max int
)
returns integer
language plpgsql
immutable
as $$
declare
  ab_pts int := a_pts[p_place - 1]; ab_pacer boolean := a_pacer[p_place - 1]; ab_uid uuid := a_uid[p_place - 1];
  be_pts int := a_pts[p_place];     be_pacer boolean := a_pacer[p_place];     be_uid uuid := a_uid[p_place];
  -- Would they be ahead of us if level on points?
  ab_wins boolean := ab_uid is not null and ((not ab_pacer and p_me_pacer) or (ab_pacer = p_me_pacer and ab_uid < p_user));
  be_wins boolean := be_uid is not null and ((not be_pacer and p_me_pacer) or (be_pacer = p_me_pacer and be_uid < p_user));
  v int;
begin
  if p_place = p_now then
    return p_mine;
  elsif p_place < p_now then
    -- Just past the one who'd be behind: level is enough when they lose the tie.
    v := be_pts + case when be_wins then 1 else 0 end;
  else
    -- Just under the one who'd be ahead.
    v := ab_pts - case when ab_wins then 0 else 1 end;
  end if;
  if v >= 0
     and (p_max is null or v <= p_max)
     and (ab_uid is null or ab_pts > v or (ab_pts = v and ab_wins))
     and (be_uid is null or v > be_pts or (v = be_pts and not be_wins)) then
    return v;
  end if;
  return null;
end;
$$;

revoke all on function public._series_place_points(int[], boolean[], uuid[], int, uuid, boolean, int, int, int) from public, anon, authenticated;

create or replace function public.admin_series_points_for_place(
  p_slug text, p_user uuid, p_place integer, p_members_only boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_round   public.series_rounds;
  v_in      boolean;
  v_pacer   boolean;
  v_listed  boolean;
  v_mine    int;
  v_from    int;     -- what an adjustment adds to (a pacer's sum before the ceiling)
  v_max     int;     -- a pacer's ceiling; NULL for members
  v_b       record;
  a_pts     int[];
  a_pacer   boolean[];
  a_uid     uuid[];
  v_n       int;
  v_now     int;
  v_place   int;
  v_pts     int;
  v_free    int;
  v_opts    jsonb := '[]'::jsonb;
  v_up      int;
  v_dn      int;
  v_k       int := 1;
  v_try     int;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    raise exception 'no round called %', p_slug using errcode = 'P0002';
  end if;

  with f as materialized (
    select x.user_id, x.pacer, x.listed, x.points
      from public._series_field(v_round.id) x
     where x.listed or x.user_id = p_user
  ),
  o as (
    select * from f where f.user_id <> p_user and f.listed and (not p_members_only or not f.pacer)
  )
  select exists (select 1 from f where f.user_id = p_user),
         (select f.pacer  from f where f.user_id = p_user),
         (select f.listed from f where f.user_id = p_user),
         (select f.points from f where f.user_id = p_user),
         (select array_agg(o.points  order by o.points desc, o.pacer, o.user_id) from o),
         (select array_agg(o.pacer   order by o.points desc, o.pacer, o.user_id) from o),
         (select array_agg(o.user_id order by o.points desc, o.pacer, o.user_id) from o)
    into v_in, v_pacer, v_listed, v_mine, a_pts, a_pacer, a_uid;

  if not v_in then
    raise exception 'they aren''t on this round''s board (not joined, excluded, a demo account, or a pacer without a seat)' using errcode = 'P0001';
  end if;
  if not v_listed then
    raise exception 'they''re hidden from leaderboards, so they have no place to move' using errcode = 'P0001';
  end if;
  if v_pacer and p_members_only then
    raise exception 'a pacer only has a board place (members only is the prize order)' using errcode = 'P0001';
  end if;

  v_from := v_mine;
  if v_pacer then
    select * into v_b from public._series_pacer_base(v_round.id, p_user);
    v_from := v_b.base + v_b.adjusted;
    v_max := v_b.ceiling;
  end if;

  v_n := coalesce(cardinality(a_pts), 0);
  -- Where they are now: everyone ahead of them, plus one.
  select count(*)::int + 1 into v_now
    from unnest(a_pts, a_pacer, a_uid) as o(points, pacer, user_id)
   where o.points > v_mine
      or (o.points = v_mine and ((not o.pacer and v_pacer) or (o.pacer = v_pacer and o.user_id < p_user)));

  v_place := greatest(1, least(coalesce(p_place, v_now), v_n + 1));
  v_pts := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_pacer, v_now, v_place, v_max);

  if v_pts is null then
    -- Without the ceiling: does the place have room at all? (says why it's shut)
    v_free := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_pacer, v_now, v_place, null);
    -- The nearest open place above and below.
    while (v_up is null and v_place - v_k >= 1) or (v_dn is null and v_place + v_k <= v_n + 1) loop
      if v_up is null and v_place - v_k >= 1 then
        v_try := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_pacer, v_now, v_place - v_k, v_max);
        if v_try is not null then
          v_up := v_place - v_k;
          v_opts := v_opts || jsonb_build_object('place', v_up, 'points', v_try,
                                                 'delta', case when v_up = v_now then 0 else v_try - v_from end);
        end if;
      end if;
      if v_dn is null and v_place + v_k <= v_n + 1 then
        v_try := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_pacer, v_now, v_place + v_k, v_max);
        if v_try is not null then
          v_dn := v_place + v_k;
          v_opts := v_opts || jsonb_build_object('place', v_dn, 'points', v_try,
                                                 'delta', case when v_dn = v_now then 0 else v_try - v_from end);
        end if;
      end if;
      v_k := v_k + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'pacer', v_pacer,
    'members_only', p_members_only,
    'from', v_now,
    'place', v_place,
    'of', v_n + 1,
    'points_now', v_mine,
    'ok', v_pts is not null,
    'points', v_pts,
    'delta', case when v_pts is null then null when v_place = v_now then 0 else v_pts - v_from end,
    'why', case when v_pts is not null then null
                when v_free is not null then 'ceiling'
                else 'tie' end,
    'ceiling', v_max,
    'ahead', case when v_place > 1 then jsonb_build_object('points', a_pts[v_place - 1], 'pacer', a_pacer[v_place - 1]) end,
    'behind', case when v_place <= v_n then jsonb_build_object('points', a_pts[v_place], 'pacer', a_pacer[v_place]) end,
    'options', v_opts
  );
end;
$$;

-- The old helper (no pacer flag or cap) has no callers left.
drop function if exists public._series_place_points(int[], boolean[], uuid[], int, uuid, int, int);

revoke all on function public.admin_series_adjust_pacer(text, uuid, integer, date, text) from public, anon;
revoke all on function public.admin_series_pacer(text, uuid) from public, anon;
grant execute on function public.admin_series_adjust_pacer(text, uuid, integer, date, text) to authenticated;
grant execute on function public.admin_series_pacer(text, uuid) to authenticated;
