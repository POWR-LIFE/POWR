-- Series prizes: getting a won prize to the winner's door.
--
-- Applies after 20261130120000_series_pacer_adjustments.sql. Independent of
-- 20261130130000_series_settle_safeupdate and 20261130150000_series_pacer_honours.
-- Nothing here changes scoring, the board, settling or who wins what.
--
--   1. series_prizes.ships and series_bounties.ships: does the prize go in the
--      post? Yes by default. A voucher code or a prize collected in person is
--      set to no in /admin/series, and nobody is asked for an address.
--   2. _series_prize_wins(): every win owed a parcel, worked out live: a result
--      that is confirmed and announced with a posted prize, or a claimed bounty
--      with a posted prize. A redraw or "Hide from the app" takes it straight
--      off here, so no push goes out and the app stops asking.
--   3. series_prize_deliveries: one row per win once anything has happened to
--      it (a push, an address, the post). It holds the address and the post.
--      Members never touch the table, only the functions below. UK only.
--   4. get_my_series_prizes() and set_my_series_prize_address(), for the app.
--   5. admin_series_deliveries(), admin_series_delivery_address(),
--      admin_series_delivery_mark() and admin_series_bounty_ships(), for
--      /admin/series → Delivery.
--   6. series_dispatch_prize_pushes(), cron every 15 minutes. Push type
--      series_prize, seeded OFF. 08:00–21:00 the member's time, a reminder 3
--      days on if there's still no address, two at most, only in the 14 days
--      after the win. It is logged in series_push_log (so the day's other
--      Series pushes count it) but never held back by the daily cap.
--   7. _series_purge_prize_addresses(), daily. The address is wiped 90 days
--      after the prize was posted, 90 days after it was marked as not needing
--      the post, or 30 days after the win stopped standing.
--
-- Validation errors are raised with a bare key as the message (bad_postcode,
-- missing_name …). The app and the admin turn the key into words in their own
-- language; no key contains ": " (the admin's rpcError strips up to it).

-- ── 1. Which prizes go in the post ──────────────────────────────────────────

alter table public.series_prizes add column if not exists ships boolean not null default true;
alter table public.series_bounties add column if not exists ships boolean not null default true;

-- ── 2. The wins owed a parcel ───────────────────────────────────────────────

create or replace function public._series_prize_wins(p_user uuid default null, p_round uuid default null)
returns table (win_kind text, win_id uuid, user_id uuid, round_id uuid, prize_kind text, place int,
               prize text, sponsor text, image_url text, won_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select 'result'::text, x.id, x.user_id, x.round_id, x.kind, x.place,
         pr.name, pr.sponsor, pr.image_url, x.announced_at
    from public.series_results x
    join public.series_prizes pr on pr.id = x.prize_id
   where x.status = 'confirmed' and x.announced_at is not null and pr.ships
     and (p_user is null or x.user_id = p_user)
     and (p_round is null or x.round_id = p_round)
  union all
  select 'bounty'::text, b.id, b.claimed_by, b.round_id, 'bounty'::text, 1,
         b.prize, b.sponsor, b.image_url, b.claimed_at
    from public.series_bounties b
   where b.status = 'claimed' and b.claimed_by is not null and b.ships
     and (p_user is null or b.claimed_by = p_user)
     and (p_round is null or b.round_id = p_round);
$$;

revoke all on function public._series_prize_wins(uuid, uuid) from public, anon, authenticated;
grant execute on function public._series_prize_wins(uuid, uuid) to service_role;

-- ── 3. The deliveries ───────────────────────────────────────────────────────

create table if not exists public.series_prize_deliveries (
  id           uuid primary key default gen_random_uuid(),
  result_id    uuid unique references public.series_results(id) on delete cascade,
  bounty_id    uuid unique references public.series_bounties(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  -- owed: no address yet · address_in · posted · delivered · not_needed (an
  -- admin said it doesn't go in the post: handed over, emailed, declined).
  status       text not null default 'owed'
               check (status in ('owed', 'address_in', 'posted', 'delivered', 'not_needed')),
  full_name    text check (full_name is null or length(full_name) <= 100),
  line1        text check (line1 is null or length(line1) <= 100),
  line2        text check (line2 is null or length(line2) <= 100),
  city         text check (city is null or length(city) <= 60),
  postcode     text check (postcode is null or length(postcode) <= 10),
  phone        text check (phone is null or length(phone) <= 24),
  country      text not null default 'GB' check (country = 'GB'),
  address_at   timestamptz,
  -- The member, or the admin who typed it in for them.
  address_by   uuid,
  carrier      text check (carrier is null or length(carrier) <= 40),
  tracking     text check (tracking is null or length(tracking) <= 80),
  posted_at    timestamptz,
  delivered_at timestamptz,
  -- A team note. Never shown in the app.
  note         text check (note is null or length(note) <= 300),
  pushes       int not null default 0,
  pushed_at    timestamptz,
  purged_at    timestamptz,
  updated_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint series_prize_deliveries_one_win check (num_nonnulls(result_id, bounty_id) = 1)
);
create index if not exists series_prize_deliveries_user on public.series_prize_deliveries (user_id);

alter table public.series_prize_deliveries enable row level security;
drop policy if exists series_prize_deliveries_admin_read on public.series_prize_deliveries;
create policy series_prize_deliveries_admin_read on public.series_prize_deliveries
  for select to authenticated using ((select public.is_admin()));
-- Writes only through the functions below. Supabase grants every new table to
-- anon and authenticated by default; RLS stops reads and writes, but not
-- TRUNCATE, so the grants go too.
revoke all on table public.series_prize_deliveries from anon;
revoke insert, update, delete, truncate, references, trigger on table public.series_prize_deliveries from authenticated;

-- A UK postcode, tidied: capitals, one space before the last three. Null when
-- it isn't one.
create or replace function public._series_uk_postcode(p text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := upper(regexp_replace(coalesce(p, ''), '\s', '', 'g'));
begin
  if v !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$' then
    return null;
  end if;
  return left(v, length(v) - 3) || ' ' || right(v, 3);
end;
$$;

-- The address as given, checked and tidied. Raises a bare key when a field
-- won't do.
create or replace function public._series_clean_address(
  p_name text, p_line1 text, p_line2 text, p_city text, p_postcode text, p_phone text)
returns table (full_name text, line1 text, line2 text, city text, postcode text, phone text)
language plpgsql
immutable
set search_path = public
as $$
declare
  v_name  text := nullif(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
  v_line1 text := nullif(regexp_replace(trim(coalesce(p_line1, '')), '\s+', ' ', 'g'), '');
  v_line2 text := nullif(regexp_replace(trim(coalesce(p_line2, '')), '\s+', ' ', 'g'), '');
  v_city  text := nullif(regexp_replace(trim(coalesce(p_city, '')), '\s+', ' ', 'g'), '');
  v_pc    text := public._series_uk_postcode(p_postcode);
  v_phone text := nullif(regexp_replace(trim(coalesce(p_phone, '')), '\s+', ' ', 'g'), '');
begin
  if v_name is null or length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'missing_name' using errcode = 'P0001';
  end if;
  if v_line1 is null or length(v_line1) > 100 then
    raise exception 'missing_line1' using errcode = 'P0001';
  end if;
  if v_line2 is not null and length(v_line2) > 100 then
    raise exception 'long_line2' using errcode = 'P0001';
  end if;
  if v_city is null or length(v_city) > 60 then
    raise exception 'missing_city' using errcode = 'P0001';
  end if;
  if v_pc is null then
    raise exception 'bad_postcode' using errcode = 'P0001';
  end if;
  if v_phone is not null and (v_phone !~ '^\+?[0-9 ()-]{7,20}$' or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 7) then
    raise exception 'bad_phone' using errcode = 'P0001';
  end if;
  return query select v_name, v_line1, v_line2, v_city, v_pc, v_phone;
end;
$$;

revoke all on function public._series_clean_address(text, text, text, text, text, text) from public, anon, authenticated;

-- Writes an address onto a win's delivery, making the row if there isn't one.
-- Callers have already checked who may.
create or replace function public._series_put_address(
  p_kind text, p_id uuid, p_user uuid, p_by uuid,
  p_name text, p_line1 text, p_line2 text, p_city text, p_postcode text, p_phone text)
returns public.series_prize_deliveries
language plpgsql
security definer
set search_path = public
as $$
declare
  a     record;
  v_row public.series_prize_deliveries;
begin
  select * into a from public._series_clean_address(p_name, p_line1, p_line2, p_city, p_postcode, p_phone);
  update public.series_prize_deliveries d
     set full_name = a.full_name, line1 = a.line1, line2 = a.line2, city = a.city,
         postcode = a.postcode, phone = a.phone, address_at = now(), address_by = p_by,
         purged_at = null,
         status = case when d.status = 'owed' then 'address_in' else d.status end,
         updated_by = p_by, updated_at = now()
   where (p_kind = 'result' and d.result_id = p_id) or (p_kind = 'bounty' and d.bounty_id = p_id)
  returning * into v_row;
  if v_row.id is null then
    insert into public.series_prize_deliveries
      (result_id, bounty_id, user_id, status, full_name, line1, line2, city, postcode, phone,
       address_at, address_by, updated_by)
    values (case when p_kind = 'result' then p_id end, case when p_kind = 'bounty' then p_id end,
            p_user, 'address_in', a.full_name, a.line1, a.line2, a.city, a.postcode, a.phone,
            now(), p_by, p_by)
    returning * into v_row;
  end if;
  return v_row;
end;
$$;

revoke all on function public._series_put_address(text, uuid, uuid, uuid, text, text, text, text, text, text) from public, anon, authenticated;

-- ── 4. The app ──────────────────────────────────────────────────────────────

-- Your wins owed a parcel in the last 180 days, newest first, with where each
-- one is. `last_address` is the last address you gave us, to fill the form
-- the next time you win.
create or replace function public.get_my_series_prizes()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'prizes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind', w.win_kind, 'id', w.win_id, 'prize_kind', w.prize_kind, 'place', w.place,
               'prize', w.prize, 'sponsor', w.sponsor, 'image_url', w.image_url, 'won_at', w.won_at,
               'round', jsonb_build_object('slug', r.slug, 'name', r.name),
               'series', s.name,
               'status', coalesce(d.status, 'owed'),
               'address', case when d.full_name is not null then jsonb_build_object(
                             'name', d.full_name, 'line1', d.line1, 'line2', d.line2, 'city', d.city,
                             'postcode', d.postcode, 'phone', d.phone) end,
               'carrier', d.carrier, 'tracking', d.tracking,
               'posted_at', d.posted_at, 'delivered_at', d.delivered_at)
             order by w.won_at desc)
        from public._series_prize_wins(v_uid, null) w
        join public.series_rounds r on r.id = w.round_id
        left join public.series_seasons s on s.id = r.season_id
        left join public.series_prize_deliveries d
               on (w.win_kind = 'result' and d.result_id = w.win_id)
               or (w.win_kind = 'bounty' and d.bounty_id = w.win_id)
       where w.won_at > now() - interval '180 days'), '[]'::jsonb),
    'last_address', (
      select jsonb_build_object('name', d.full_name, 'line1', d.line1, 'line2', d.line2,
                                'city', d.city, 'postcode', d.postcode, 'phone', d.phone)
        from public.series_prize_deliveries d
       where d.user_id = v_uid and d.full_name is not null
       order by d.address_at desc nulls last limit 1)
  );
end;
$$;

-- Your address for one of your wins. Until it's in the post you can change it.
create or replace function public.set_my_series_prize_address(
  p_kind text, p_id uuid, p_name text, p_line1 text, p_line2 text, p_city text, p_postcode text,
  p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_state text;
  v_row   public.series_prize_deliveries;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from public._series_prize_wins(v_uid, null) w
                  where w.win_kind = p_kind and w.win_id = p_id) then
    raise exception 'not_yours' using errcode = 'P0001';
  end if;
  select d.status into v_state from public.series_prize_deliveries d
   where (p_kind = 'result' and d.result_id = p_id) or (p_kind = 'bounty' and d.bounty_id = p_id)
   for update;
  if v_state in ('posted', 'delivered') then
    raise exception 'already_posted' using errcode = 'P0001';
  end if;
  if v_state = 'not_needed' then
    raise exception 'not_needed' using errcode = 'P0001';
  end if;
  v_row := public._series_put_address(p_kind, p_id, v_uid, v_uid, p_name, p_line1, p_line2, p_city, p_postcode, p_phone);
  return jsonb_build_object('status', v_row.status, 'postcode', v_row.postcode);
end;
$$;

-- ── 5. The admin ────────────────────────────────────────────────────────────

-- Every win owed a parcel in the round, with its delivery, and any delivery
-- whose win no longer stands (redrawn, hidden again, or its prize set to not
-- posted), flagged `withdrawn`. Email is there to chase a winner who hasn't
-- answered.
create or replace function public.admin_series_deliveries(p_slug text)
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
    raise exception 'no round called %', p_slug using errcode = 'P0001';
  end if;
  return coalesce((
    with wins as (
      select w.*, false as withdrawn from public._series_prize_wins(null, v_round.id) w
      union all
      -- Deliveries whose win has gone.
      select case when d.result_id is not null then 'result' else 'bounty' end,
             coalesce(d.result_id, d.bounty_id), d.user_id, v_round.id,
             coalesce(x.kind, 'bounty'), coalesce(x.place, 1),
             coalesce(pr.name, b.prize), coalesce(pr.sponsor, b.sponsor), coalesce(pr.image_url, b.image_url),
             coalesce(x.announced_at, b.claimed_at, d.created_at), true
        from public.series_prize_deliveries d
        left join public.series_results x on x.id = d.result_id
        left join public.series_prizes pr on pr.id = x.prize_id
        left join public.series_bounties b on b.id = d.bounty_id
       where coalesce(x.round_id, b.round_id) = v_round.id
         and not exists (select 1 from public._series_prize_wins(null, v_round.id) w
                          where w.win_id = coalesce(d.result_id, d.bounty_id))
    )
    select jsonb_agg(jsonb_build_object(
             'kind', w.win_kind, 'id', w.win_id, 'withdrawn', w.withdrawn,
             'prize_kind', w.prize_kind, 'place', w.place, 'prize', w.prize, 'sponsor', w.sponsor,
             'won_at', w.won_at,
             'user', jsonb_build_object(
               'id', w.user_id,
               'name', coalesce(nullif(trim(p.display_name), ''), p.username, 'POWR member'),
               'username', p.username, 'referral_code', p.referral_code,
               'email', (select u.email from auth.users u where u.id = w.user_id)),
             'status', coalesce(d.status, 'owed'),
             'address', case when d.full_name is not null then jsonb_build_object(
                           'name', d.full_name, 'line1', d.line1, 'line2', d.line2, 'city', d.city,
                           'postcode', d.postcode, 'phone', d.phone, 'country', d.country) end,
             'address_at', d.address_at, 'address_by_admin', d.address_by is not null and d.address_by <> w.user_id,
             'carrier', d.carrier, 'tracking', d.tracking, 'posted_at', d.posted_at,
             'delivered_at', d.delivered_at, 'note', d.note,
             'pushes', coalesce(d.pushes, 0), 'pushed_at', d.pushed_at, 'purged_at', d.purged_at)
           order by w.withdrawn, case w.prize_kind when 'place' then 0 when 'bounty' then 90 else 50 end,
                    w.place, w.won_at)
      from wins w
      join public.profiles p on p.id = w.user_id
      left join public.series_prize_deliveries d
             on (w.win_kind = 'result' and d.result_id = w.win_id)
             or (w.win_kind = 'bounty' and d.bounty_id = w.win_id)
  ), '[]'::jsonb);
end;
$$;

-- An address an admin got by other means (an email, a DM) typed in for the
-- winner. Works at any stage, so a wrong address can be put right.
create or replace function public.admin_series_delivery_address(
  p_kind text, p_id uuid, p_name text, p_line1 text, p_line2 text, p_city text, p_postcode text,
  p_phone text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_user uuid;
  v_row  public.series_prize_deliveries;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select w.user_id into v_user from public._series_prize_wins(null, null) w
   where w.win_kind = p_kind and w.win_id = p_id;
  if v_user is null then
    select d.user_id into v_user from public.series_prize_deliveries d
     where (p_kind = 'result' and d.result_id = p_id) or (p_kind = 'bounty' and d.bounty_id = p_id);
  end if;
  if v_user is null then
    raise exception 'no_such_win' using errcode = 'P0001';
  end if;
  v_row := public._series_put_address(p_kind, p_id, v_user, v_uid, p_name, p_line1, p_line2, p_city, p_postcode, p_phone);
  return jsonb_build_object('status', v_row.status, 'postcode', v_row.postcode);
end;
$$;

-- Move a delivery on: posted (with carrier and tracking), delivered,
-- not_needed, or open (back to waiting: the post is undone). The note is
-- changed when one is passed ('' clears it).
create or replace function public.admin_series_delivery_mark(
  p_kind text, p_id uuid, p_status text, p_carrier text default null, p_tracking text default null,
  p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_user uuid;
  v_row  public.series_prize_deliveries;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  if p_status not in ('posted', 'delivered', 'not_needed', 'open') then
    raise exception 'bad_status' using errcode = 'P0001';
  end if;
  select * into v_row from public.series_prize_deliveries d
   where (p_kind = 'result' and d.result_id = p_id) or (p_kind = 'bounty' and d.bounty_id = p_id)
   for update;
  if v_row.id is null then
    select w.user_id into v_user from public._series_prize_wins(null, null) w
     where w.win_kind = p_kind and w.win_id = p_id;
    if v_user is null then
      raise exception 'no_such_win' using errcode = 'P0001';
    end if;
    insert into public.series_prize_deliveries (result_id, bounty_id, user_id, updated_by)
    values (case when p_kind = 'result' then p_id end, case when p_kind = 'bounty' then p_id end, v_user, v_uid)
    returning * into v_row;
  end if;
  if p_status = 'posted' and v_row.full_name is null then
    raise exception 'no_address' using errcode = 'P0001';
  end if;
  if p_status = 'delivered' and v_row.status not in ('address_in', 'posted', 'delivered') then
    raise exception 'no_address' using errcode = 'P0001';
  end if;

  update public.series_prize_deliveries d
     set status = case p_status
                    when 'open' then case when d.full_name is not null then 'address_in' else 'owed' end
                    else p_status end,
         carrier = case when p_status = 'posted' then nullif(trim(coalesce(p_carrier, '')), '')
                        when p_status = 'open' then null else d.carrier end,
         tracking = case when p_status = 'posted' then nullif(trim(coalesce(p_tracking, '')), '')
                         when p_status = 'open' then null else d.tracking end,
         posted_at = case when p_status in ('posted', 'delivered') then coalesce(d.posted_at, now())
                          when p_status = 'open' then null else d.posted_at end,
         delivered_at = case when p_status = 'delivered' then coalesce(d.delivered_at, now())
                             when p_status in ('open', 'posted') then null else d.delivered_at end,
         note = case when p_note is null then d.note else nullif(trim(p_note), '') end,
         updated_by = v_uid, updated_at = now()
   where d.id = v_row.id
  returning * into v_row;
  return jsonb_build_object('status', v_row.status);
end;
$$;

-- A bounty's prize in the post or not. admin_series_place_bounty is left as
-- it is: the admin page calls this straight after placing one that isn't.
create or replace function public.admin_series_bounty_ships(p_id uuid, p_ships boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  update public.series_bounties set ships = coalesce(p_ships, true) where id = p_id;
  if not found then
    raise exception 'no_such_win' using errcode = 'P0001';
  end if;
end;
$$;

-- ── 6. The push ─────────────────────────────────────────────────────────────

insert into public.notification_config (type, category, description, class, daily_cap, enabled) values
  ('series_prize', 'rewards',
   'Series: you won a prize that goes in the post, so add your delivery address. Sent once results are announced (or a bounty is claimed), between 08:00 and 21:00 your time, with one reminder 3 days later if there''s still no address. No member setting turns it off: it''s about a prize they won.',
   'receipt', 1, false)
on conflict (type) do nothing;

create or replace function public.series_dispatch_prize_pushes(p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_targets jsonb := '[]'::jsonb;
  v_n       int := 0;
  t         record;
begin
  if not exists (select 1 from public.notification_config where type = 'series_prize' and enabled) then
    return jsonb_build_object('on', false, 'sent', 0, 'dry_run', p_dry_run);
  end if;
  for t in
    select w.user_id, pr.timezone,
           min(s.name) as series,
           jsonb_agg(jsonb_build_object('prize', w.prize, 'kind', w.prize_kind, 'place', w.place)
                     order by w.won_at) as items,
           array_agg(w.win_id) filter (where w.win_kind = 'result') as results,
           array_agg(w.win_id) filter (where w.win_kind = 'bounty') as bounties,
           bool_and(coalesce(d.pushes, 0) > 0) as reminder
      from public._series_prize_wins(null, null) w
      join public.profiles pr on pr.id = w.user_id
      join public.series_rounds r on r.id = w.round_id
      left join public.series_seasons s on s.id = r.season_id
      left join public.series_prize_deliveries d
             on (w.win_kind = 'result' and d.result_id = w.win_id)
             or (w.win_kind = 'bounty' and d.bounty_id = w.win_id)
     where coalesce(d.status, 'owed') = 'owed'
       and w.won_at > now() - interval '14 days'
       and coalesce(d.pushes, 0) < 2
       and (d.pushed_at is null or d.pushed_at < now() - interval '3 days')
       and public._series_enabled_for(w.user_id) and not public._series_is_demo(w.user_id)
       and public._series_local_now(pr.timezone)::time >= '08:00'
       and public._series_local_now(pr.timezone)::time < '21:00'
     group by w.user_id, pr.timezone
  loop
    if p_dry_run then
      v_n := v_n + 1;
      continue;
    end if;
    insert into public.series_push_log (user_id, kind, local_day)
    values (t.user_id, 'prize', public._series_local_now(t.timezone)::date)
    on conflict do nothing;
    if not found then
      continue;
    end if;
    v_n := v_n + 1;
    insert into public.series_prize_deliveries (result_id, user_id, pushes, pushed_at)
    select x, t.user_id, 1, now() from unnest(coalesce(t.results, '{}'::uuid[])) x
    on conflict (result_id) do update
      set pushes = public.series_prize_deliveries.pushes + 1, pushed_at = now(), updated_at = now();
    insert into public.series_prize_deliveries (bounty_id, user_id, pushes, pushed_at)
    select x, t.user_id, 1, now() from unnest(coalesce(t.bounties, '{}'::uuid[])) x
    on conflict (bounty_id) do update
      set pushes = public.series_prize_deliveries.pushes + 1, pushed_at = now(), updated_at = now();
    v_targets := v_targets || jsonb_build_object(
      'target_user_id', t.user_id, 'type', 'series_prize',
      'payload', jsonb_build_object('items', t.items, 'series', t.series, 'reminder', t.reminder));
  end loop;
  if not p_dry_run then
    perform public._series_send_pushes(v_targets);
  end if;
  return jsonb_build_object('on', true, 'sent', v_n, 'dry_run', p_dry_run);
end;
$$;

-- ── 7. Wiping old addresses ─────────────────────────────────────────────────

create or replace function public._series_purge_prize_addresses()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  update public.series_prize_deliveries d
     set full_name = null, line1 = null, line2 = null, city = null, postcode = null, phone = null,
         purged_at = now(), updated_at = now()
   where d.purged_at is null
     and (d.full_name is not null or d.phone is not null)
     and ((d.posted_at is not null and d.posted_at < now() - interval '90 days')
          or (d.status = 'not_needed' and d.updated_at < now() - interval '90 days')
          or (d.updated_at < now() - interval '30 days'
              and not exists (select 1 from public._series_prize_wins(d.user_id, null) w
                               where w.win_id = coalesce(d.result_id, d.bounty_id))));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.series_dispatch_prize_pushes(boolean) from public, anon, authenticated;
revoke all on function public._series_purge_prize_addresses() from public, anon, authenticated;
grant execute on function public.series_dispatch_prize_pushes(boolean) to service_role;
grant execute on function public._series_purge_prize_addresses() to service_role;

revoke all on function public.get_my_series_prizes() from public, anon;
revoke all on function public.set_my_series_prize_address(text, uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.admin_series_deliveries(text) from public, anon;
revoke all on function public.admin_series_delivery_address(text, uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.admin_series_delivery_mark(text, uuid, text, text, text, text) from public, anon;
revoke all on function public.admin_series_bounty_ships(uuid, boolean) from public, anon;
grant execute on function public.get_my_series_prizes() to authenticated;
grant execute on function public.set_my_series_prize_address(text, uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_series_deliveries(text) to authenticated;
grant execute on function public.admin_series_delivery_address(text, uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_series_delivery_mark(text, uuid, text, text, text, text) to authenticated;
grant execute on function public.admin_series_bounty_ships(uuid, boolean) to authenticated;

select cron.unschedule('series-prize-pushes') where exists (select 1 from cron.job where jobname = 'series-prize-pushes');
select cron.schedule('series-prize-pushes', '*/15 * * * *', $cron$ select public.series_dispatch_prize_pushes() $cron$);
select cron.unschedule('series-prize-purge') where exists (select 1 from cron.job where jobname = 'series-prize-purge');
select cron.schedule('series-prize-purge', '40 3 * * *', $cron$ select public._series_purge_prize_addresses() $cron$);
