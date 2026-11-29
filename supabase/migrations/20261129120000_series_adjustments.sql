-- Series adjustments: an admin corrects a member's Series points by hand.
--
-- Why: members write in when a workout didn't track ("my run on Sunday never
-- synced"). The board only scores tracked sessions (_series_ledger: not
-- manual, not flagged, not sleep), so until now there was no way to put it
-- right. This adds one primitive, a dated points adjustment with a reason, and
-- everything that reads Series points picks it up: the board, the app's
-- drawer, the Draw's day count, bounties, results and trophies.
--
-- "Move someone to a place" is the same primitive: admin_series_points_for_place
-- works out the points that put a member at a place on the board as it stands,
-- and the admin saves that as an adjustment with a reason. Places only ever
-- come from points, so the board, the drawer and the results can't disagree.
--
--   1. series_adjustments: round, member, the London day it belongs to, points
--      (+ or −, never 0, within ±1,000), the activity it stands in for
--      (optional), whether it counts as a day logged for The Draw, the reason,
--      who made it. Removing one keeps the row (removed_at/by/reason), so a
--      dispute can always be traced. Admin read only; writes go through the
--      functions below.
--   2. _series_scored(round): the ledger with each session's Series points
--      (moment multipliers applied). Lifted out of _series_day_points as is,
--      so the admin view below scores sessions exactly as the board does.
--   3. _series_day_points: + the round's adjustments on their day. A positive
--      one with counts_day makes the day count for The Draw.
--   4. get_series_paths (the app's "you vs the podium" drawer): adjustments
--      join their day under the activity they stand in for ('other' when none),
--      so the drawer's totals still equal the board's.
--   5. admin_series_board: + each member's adjusted total and count.
--   6. admin_series_adjust / admin_series_remove_adjustment /
--      admin_series_adjustments / admin_series_member (every session in the
--      round and why it did or didn't count) / admin_series_points_for_place.
--
-- Rules: board only, the wallet is never touched (wallet corrections stay on
-- the member's admin profile, as with Live Events). No adjustment once the
-- round's results are confirmed. A day's Series points never go below 0 (so
-- the drawer, which skips empty days, keeps matching the board). Adjustments
-- aren't multiplied: the admin enters the Series points to add.
--
-- Not affected, on purpose: who was in All In's top N at its start, the crown
-- (gym court) and duels. Those read sessions only.
--
-- Error messages avoid ": " because the admin's rpcError strips up to the first
-- one (as in 20261118160000_series_bounties.sql).

-- ── 1. The table ─────────────────────────────────────────────────────────────

create table if not exists public.series_adjustments (
  id             uuid        primary key default gen_random_uuid(),
  round_id       uuid        not null references public.series_rounds(id) on delete cascade,
  user_id        uuid        not null references public.profiles(id) on delete cascade,
  day            date        not null,
  points         integer     not null check (points <> 0 and points between -1000 and 1000),
  activity       public.activity_type check (activity is distinct from 'sleep'),
  counts_day     boolean     not null default true,
  reason         text        not null check (btrim(reason) <> ''),
  admin_id       uuid        references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  removed_at     timestamptz,
  removed_by     uuid        references auth.users(id) on delete set null,
  removed_reason text
);

comment on table public.series_adjustments is
  'An admin''s correction to a member''s Series points on one day of a round (20261129120000). Board only; never the wallet. Removed rows stay, with removed_at.';

create index if not exists series_adjustments_round_user_idx
  on public.series_adjustments (round_id, user_id) where removed_at is null;

alter table public.series_adjustments enable row level security;

drop policy if exists "Admins read Series adjustments" on public.series_adjustments;
create policy "Admins read Series adjustments"
  on public.series_adjustments for select
  using (public.is_admin());

revoke all on table public.series_adjustments from anon;
grant select on table public.series_adjustments to authenticated;

-- ── 2. Sessions with their Series points ────────────────────────────────────

-- Body lifted unchanged from _series_day_points (20261025120000 as live on
-- 2026-11-29). get_series_paths keeps its own copy, scoped to the people it
-- draws.
create or replace function public._series_scored(p_round uuid)
returns table (user_id uuid, session_id uuid, day date, type public.activity_type, partner_id uuid,
               started_at timestamptz, pts integer, counts boolean, spts integer)
language sql
stable
security definer
set search_path = public
as $$
  with r as (
    select starts_at, ends_at from public.series_rounds where id = p_round
  ),
  led as materialized (
    select l.* from r, public._series_ledger(r.starts_at, r.ends_at) l
  ),
  mo as (
    select * from public.series_moments where round_id = p_round and multiplier > 1
  ),
  -- All In: who was in the top N (by Series points before it started) and so misses out.
  allin_top as (
    select m.id as moment_id, x.user_id
      from mo m
      cross join lateral (
        select l.user_id from led l
         where l.started_at < m.starts_at and l.counts
         group by l.user_id
         order by sum(l.pts) desc, l.user_id
         limit m.top_n) x
     where m.kind = 'all_in'
  )
  select l.user_id, l.session_id, l.day, l.type, l.partner_id, l.started_at, l.pts, l.counts,
         round(l.pts * coalesce((
           select max(m.multiplier) from mo m
            where l.started_at >= m.starts_at and l.started_at < m.ends_at
              and (m.kind <> 'double_down' or m.activities is null or l.type::text = any (m.activities))
              and (m.kind <> 'event_night' or l.partner_id = m.partner_id)
              and (m.kind <> 'all_in' or not exists (
                     select 1 from allin_top t where t.moment_id = m.id and t.user_id = l.user_id))
         ), 1))::int
    from led l;
$$;

revoke all on function public._series_scored(uuid) from public, anon, authenticated;

-- ── 3. Day points, with adjustments ─────────────────────────────────────────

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
     where a.round_id = p_round and a.removed_at is null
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

-- ── 4. The app's drawer: adjustments join their day ─────────────────────────

-- Restated from 20261119120000_series_paths.sql as live on 2026-11-29; only
-- by_type and by_day change.
create or replace function public.get_series_paths(p_slug text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_round public.series_rounds;
  v_blind boolean;
  v_ids   uuid[];
  v_me    jsonb;
  v_out   jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_slug is not null then
    select * into v_round from public.series_rounds where slug = p_slug and (published or public.is_admin());
  else
    select * into v_round from public.series_rounds
     where published and now() >= starts_at and now() < ends_at order by starts_at limit 1;
  end if;
  if v_round.id is null or now() < v_round.starts_at then
    return null;
  end if;
  v_blind := exists (select 1 from public.series_moments m
                      where m.round_id = v_round.id and m.kind = 'blind' and now() >= m.starts_at and now() < m.ends_at);

  -- The board as get_series_board ranks it: listed members and pacers, plus you.
  with field as materialized (
    select * from public._series_field(v_round.id) where listed or user_id = v_uid
  ),
  ranked as (
    select f.user_id, f.pacer, row_number() over (order by f.points desc, f.pacer, f.user_id)::int as rank
      from field f
  ),
  podium as (
    select r.user_id from ranked r
     where r.rank <= 3
       and not v_blind
       and (select count(*) from ranked x where x.rank <= 3 and not x.pacer) = 3
  ),
  me as (
    select f.user_id, f.points from field f where f.user_id = v_uid and not f.pacer
  )
  select (select array_agg(distinct x.user_id)
            from (select user_id from podium union all select user_id from me) x),
         -- Your place, and the place 1 to 200 more points would give you with
         -- everyone else where they are now: "one gym visit moves you up about
         -- 85 places". The board's own order (points, members before pacers,
         -- then id), so +0 is the rank the board shows. Hidden in Blind Mode.
         (select case when v_blind then null else jsonb_build_object(
                   'rank', (select r.rank from ranked r where r.user_id = me.user_id),
                   'points', me.points,
                   'ladder', (select jsonb_agg(
                                ((select count(*) from field f
                                   where f.user_id <> me.user_id
                                     and (f.points > me.points + k
                                          or (f.points = me.points + k and not f.pacer and f.user_id < me.user_id)))::int + 1)
                                order by k)
                              from generate_series(1, 200) k)) end
            from me)
    into v_ids, v_me;

  if v_ids is null then
    return jsonb_build_object('round', v_round.slug, 'blind', v_blind, 'me', v_me, 'paths', '[]'::jsonb);
  end if;

  with r as (
    select v_round.starts_at as starts_at, v_round.ends_at as ends_at,
           (v_round.starts_at at time zone 'Europe/London')::date as day1,
           (v_round.ends_at at time zone 'Europe/London')::date as day_end
  ),
  led as materialized (
    select l.* from r, public._series_ledger(r.starts_at, r.ends_at) l
  ),
  mo as (
    select * from public.series_moments where round_id = v_round.id and multiplier > 1
  ),
  -- Copied from _series_scored (20261129120000) so the totals agree.
  allin_top as (
    select m.id as moment_id, x.user_id
      from mo m
      cross join lateral (
        select l.user_id from led l
         where l.started_at < m.starts_at and l.counts
         group by l.user_id
         order by sum(l.pts) desc, l.user_id
         limit m.top_n) x
     where m.kind = 'all_in'
  ),
  scored as (
    select l.*,
           round(l.pts * coalesce((
             select max(m.multiplier) from mo m
              where l.started_at >= m.starts_at and l.started_at < m.ends_at
                and (m.kind <> 'double_down' or m.activities is null or l.type::text = any (m.activities))
                and (m.kind <> 'event_night' or l.partner_id = m.partner_id)
                and (m.kind <> 'all_in' or not exists (
                       select 1 from allin_top t where t.moment_id = m.id and t.user_id = l.user_id))
           ), 1))::int as spts
      from led l
     where l.user_id = any (v_ids)
  ),
  -- Sessions by activity, plus an admin's adjustments under the activity they
  -- stand in for ('other' when none). A positive adjustment for an activity
  -- counts as one session of it (it stands in for one that didn't track).
  acts as (
    select l.user_id, l.day, l.type::text as type, l.spts as pts, (l.spts > 0)::int as n
      from scored l
     where l.counts
    union all
    select a.user_id, a.day, coalesce(a.activity::text, 'other'), a.points,
           (a.activity is not null and a.points > 0)::int
      from public.series_adjustments a
      cross join r
     where a.round_id = v_round.id and a.removed_at is null
       and a.user_id = any (v_ids)
       and a.day >= r.day1 and a.day < r.day_end
  ),
  by_type as (
    select a.user_id, (a.day - r.day1 + 1)::int as day, a.type, sum(a.pts)::int as pts, sum(a.n)::int as n
      from acts a
      cross join r
     group by a.user_id, a.day, r.day1, a.type
  ),
  -- A day's points are everything on it (a take-away included); its acts are
  -- the activities that come out ahead. Days on 0 are left out, as before.
  by_day as (
    select t.user_id, t.day, sum(t.pts)::int as pts,
           coalesce(jsonb_agg(jsonb_build_object('type', t.type, 'pts', t.pts, 'n', t.n) order by t.pts desc, t.type)
                      filter (where t.pts > 0), '[]'::jsonb) as acts
      from by_type t
     group by t.user_id, t.day
    having sum(t.pts) > 0
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', u.id,
           'you', u.id = v_uid,
           'points', coalesce((select sum(d.pts) from by_day d where d.user_id = u.id), 0),
           'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'pts', d.pts, 'acts', d.acts) order by d.day)
                               from by_day d where d.user_id = u.id), '[]'::jsonb)
         )), '[]'::jsonb)
    into v_out
    from unnest(v_ids) as u(id);

  return jsonb_build_object('round', v_round.slug, 'blind', v_blind, 'me', v_me, 'paths', v_out);
end;
$$;

-- ── 5. The admin board: who has been adjusted ───────────────────────────────

-- Restated from the live definition on 2026-11-29; adds `adjusted` (the net
-- of a member's adjustments) and `adjustments` (how many) to each row.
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
  adj as (
    select a.user_id, sum(a.points)::int as pts, count(*)::int as n
      from public.series_adjustments a
     where a.round_id = v_round.id and a.removed_at is null
     group by a.user_id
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
      left join adj on adj.user_id = r.user_id and not r.pacer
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

-- ── 6. The admin functions ──────────────────────────────────────────────────

-- Where a member stands now: the board's own order (listed members + pacers,
-- plus them if they're hidden from leaderboards, who then have no place).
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
  me as (select * from f where user_id = p_user and not pacer)
  select jsonb_build_object(
    'points', me.points,
    'today', me.today,
    'days', cardinality(me.days),
    'listed', me.listed,
    'rank', (select r.rank from ranked r where r.user_id = p_user),
    'real_rank', (select r.real_rank from ranked r where r.user_id = p_user),
    'board', (select count(*) from ranked),
    'members', (select count(*) from ranked where not pacer),
    'adjusted', (select sum(a.points) from public.series_adjustments a
                  where a.round_id = p_round and a.user_id = p_user and a.removed_at is null)
  )
  from me;
$$;

revoke all on function public._series_admin_standing(uuid, uuid) from public, anon, authenticated;

-- A day's Series points for one member (sessions + adjustments), 0 when none.
create or replace function public._series_member_day(p_round uuid, p_user uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select d.pts from public._series_day_points(p_round) d
      join public.series_rounds r on r.id = p_round
     where d.user_id = p_user
       and d.day = p_day - (r.starts_at at time zone 'Europe/London')::date + 1), 0);
$$;

revoke all on function public._series_member_day(uuid, uuid, date) from public, anon, authenticated;

create or replace function public.admin_series_adjust(
  p_slug       text,
  p_user       uuid,
  p_points     integer,
  p_day        date,
  p_reason     text,
  p_activity   text    default null,
  p_counts_day boolean default true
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
  v_act    public.activity_type;
  v_dayp   int;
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
    raise exception 'the round hasn''t started, so there are no points to correct yet' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.series_results where round_id = v_round.id and status = 'confirmed') then
    raise exception 'the results are confirmed, so this board is final. Redraw a result on Results instead' using errcode = 'P0001';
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

  if nullif(btrim(coalesce(p_activity, '')), '') is not null then
    begin
      v_act := btrim(p_activity)::public.activity_type;
    exception when invalid_text_representation then
      raise exception 'unknown activity %', p_activity using errcode = 'P0001';
    end;
    if v_act = 'sleep' then
      raise exception 'sleep doesn''t score in the Series' using errcode = 'P0001';
    end if;
  end if;

  if not exists (select 1 from public._series_points(v_round.id) x where x.user_id = p_user) then
    raise exception 'they aren''t in this round (not joined, excluded, or a demo account)' using errcode = 'P0001';
  end if;

  v_dayp := public._series_member_day(v_round.id, p_user, p_day);
  if v_dayp + p_points < 0 then
    raise exception 'they have % Series points on %, so take away % at most from that day',
      v_dayp, to_char(p_day, 'FMDy FMDD Mon'), v_dayp using errcode = 'P0001';
  end if;

  insert into public.series_adjustments (round_id, user_id, day, points, activity, counts_day, reason, admin_id)
  values (v_round.id, p_user, p_day, p_points, v_act, coalesce(p_counts_day, true), btrim(p_reason), auth.uid())
  returning id into v_id;

  -- The app's live board listens for this (as after a session lands).
  begin
    perform realtime.send(jsonb_build_object('at', now()), 'tick', 'series-board', false);
  exception when others then
    null;
  end;

  return coalesce(public._series_admin_standing(v_round.id, p_user), '{}'::jsonb)
      || jsonb_build_object(
           'adjustment_id', v_id,
           'results_drawn', exists (select 1 from public.series_results where round_id = v_round.id and status = 'provisional'));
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
  v_dayp := public._series_member_day(v_adj.round_id, v_adj.user_id, v_adj.day);
  if v_dayp - v_adj.points < 0 then
    raise exception 'removing it would leave % below 0 Series points on that day. Remove the take-away first',
      to_char(v_adj.day, 'FMDy FMDD Mon') using errcode = 'P0001';
  end if;

  update public.series_adjustments
     set removed_at = now(), removed_by = auth.uid(), removed_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = p_id;

  begin
    perform realtime.send(jsonb_build_object('at', now()), 'tick', 'series-board', false);
  exception when others then
    null;
  end;

  return coalesce(public._series_admin_standing(v_adj.round_id, v_adj.user_id), '{}'::jsonb)
      || jsonb_build_object(
           'adjustment_id', p_id,
           'results_drawn', exists (select 1 from public.series_results where round_id = v_adj.round_id and status = 'provisional'));
end;
$$;

-- Every adjustment in a round (removed ones too), newest first. With p_user,
-- one member's only.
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
             'user_id', a.user_id,
             'name', coalesce(nullif(trim(p.display_name), ''), p.username, 'POWR member'),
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
      join public.profiles p on p.id = a.user_id
      left join public.profiles ap on ap.id = a.admin_id
      left join public.profiles rp on rp.id = a.removed_by
     where a.round_id = v_round.id
       and (p_user is null or a.user_id = p_user)
  ), '[]'::jsonb);
end;
$$;

-- One member's round, for checking a "my workout didn't count" message:
-- where they stand, each day (sessions + adjustments), every session in the
-- round window with what it scored or why it didn't, the round's boosts, and
-- their adjustments.
create or replace function public.admin_series_member(p_slug text, p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_round  public.series_rounds;
  v_day1   date;
  v_out    jsonb;
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  select * into v_round from public.series_rounds where slug = p_slug;
  if v_round.id is null then
    raise exception 'no round called %', p_slug using errcode = 'P0002';
  end if;
  v_day1 := (v_round.starts_at at time zone 'Europe/London')::date;

  with sc as materialized (
    select * from public._series_scored(v_round.id) s where s.user_id = p_user
  ),
  sess as (
    select a.id, a.type, a.started_at, a.ended_at, a.duration_sec, a.verification, a.flagged, a.flag_reason,
           a.raw_activity_name, a.device_id, a.created_at,
           coalesce((select sum(pt.amount) from public.point_transactions pt
                      where pt.session_id = a.id and pt.type in ('earn', 'streak')), 0)::int as wallet_pts,
           sc.counts, sc.spts, sc.session_id is not null as in_ledger
      from public.activity_sessions a
      left join sc on sc.session_id = a.id
     where a.user_id = p_user
       and a.started_at >= v_round.starts_at
       and a.started_at < least(v_round.ends_at, now())
  ),
  days as (
    select d.day, d.pts, d.paid from public._series_day_points(v_round.id) d where d.user_id = p_user
  ),
  adj as (
    select a.day, sum(a.points)::int as pts
      from public.series_adjustments a
     where a.round_id = v_round.id and a.user_id = p_user and a.removed_at is null
     group by a.day
  )
  select jsonb_build_object(
    'round', v_round.slug,
    'day1', v_day1,
    'days_total', ((v_round.ends_at at time zone 'Europe/London')::date - v_day1),
    'draw_days', v_round.draw_days,
    'results', (select case when bool_or(status = 'confirmed') then 'confirmed'
                            when bool_or(status = 'provisional') then 'provisional' end
                  from public.series_results where round_id = v_round.id and status <> 'void'),
    'member', (select jsonb_build_object(
                 'user_id', p.id,
                 'name', coalesce(nullif(trim(p.display_name), ''), p.username, 'POWR member'),
                 'username', p.username,
                 'member_id', p.referral_code,
                 'listed', coalesce(p.show_on_leaderboard, true),
                 'joined_at', (select e.joined_at from public.series_entries e
                                where e.user_id = p.id and e.season_id = v_round.season_id),
                 'excluded', (select x.reason from public.series_exclusions x
                               where x.user_id = p.id and (x.round_id is null or x.round_id = v_round.id)
                               order by x.created_at desc limit 1),
                 'demo', public._series_is_demo(p.id))
                 from public.profiles p where p.id = p_user),
    'standing', public._series_admin_standing(v_round.id, p_user),
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
               'day', v_day1 + d.day - 1, 'n', d.day, 'pts', d.pts, 'paid', d.paid,
               'adjusted', coalesce(adj.pts, 0)) order by d.day)
        from days d left join adj on adj.day = v_day1 + d.day - 1), '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'type', s.type, 'name', s.raw_activity_name,
               'day', (s.started_at at time zone 'Europe/London')::date,
               'started_at', s.started_at, 'ended_at', s.ended_at, 'minutes', round(s.duration_sec / 60.0),
               'synced_at', s.created_at, 'verification', s.verification, 'device', s.device_id,
               'wallet_pts', s.wallet_pts, 'series_pts', case when s.in_ledger and s.counts then s.spts else 0 end,
               'boosted', s.in_ledger and s.counts and s.spts <> s.wallet_pts,
               -- Why a session scored nothing on the board, in _series_ledger's order.
               'why_not', case
                 when s.type = 'sleep' then 'sleep'
                 when s.verification = 'manual' then 'manual'
                 when coalesce(s.flagged, false) then 'flagged'
                 when not s.in_ledger then 'not_counted'
                 when not s.counts then 'over_cap'
                 when s.wallet_pts <= 0 then 'no_points'
               end,
               'flag_reason', s.flag_reason) order by s.started_at)
        from sess s), '[]'::jsonb),
    'moments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', m.name, 'kind', m.kind, 'starts_at', m.starts_at, 'ends_at', m.ends_at,
               'multiplier', m.multiplier, 'activities', m.activities, 'top_n', m.top_n) order by m.starts_at)
        from public.series_moments m where m.round_id = v_round.id and m.multiplier > 1), '[]'::jsonb),
    'adjustments', public.admin_series_adjustments(p_slug, p_user)
  ) into v_out;
  return v_out;
end;
$$;

-- The Series points that put a member at a place, given everyone else in the
-- board's own order (points desc, members before pacers, then id) as arrays.
-- Moving up takes the fewest points, moving down keeps the most. NULL when the
-- place has no room (the two around it are level and the tie-break is against
-- them).
create or replace function public._series_place_points(
  a_pts int[], a_pacer boolean[], a_uid uuid[], p_mine int, p_user uuid, p_now int, p_place int
)
returns integer
language plpgsql
immutable
as $$
declare
  ab_pts int := a_pts[p_place - 1]; ab_pacer boolean := a_pacer[p_place - 1]; ab_uid uuid := a_uid[p_place - 1];
  be_pts int := a_pts[p_place];     be_pacer boolean := a_pacer[p_place];     be_uid uuid := a_uid[p_place];
  v int;
begin
  if p_place = p_now then
    return p_mine;
  elsif p_place < p_now then
    -- Just past the one who'd be behind them (level is enough when the tie-break puts them first).
    v := be_pts + case when be_pacer or be_uid > p_user then 0 else 1 end;
  else
    -- Just under the one who'd be ahead of them.
    v := ab_pts - case when not ab_pacer and ab_uid < p_user then 0 else 1 end;
  end if;
  if v >= 0
     and (ab_uid is null or ab_pts > v or (ab_pts = v and not ab_pacer and ab_uid < p_user))
     and (be_uid is null or v > be_pts or (v = be_pts and (be_pacer or be_uid > p_user))) then
    return v;
  end if;
  return null;
end;
$$;

revoke all on function public._series_place_points(int[], boolean[], uuid[], int, uuid, int, int) from public, anon, authenticated;

-- What it takes to put a member at a place, with everyone else where they are
-- now. p_members_only: count members only (the prize order) instead of the
-- whole board. When the place has no room, `options` gives the nearest open
-- place on each side. An estimate: people keep logging, and pacers re-pace
-- when the real top 3 changes. admin_series_adjust returns where they land.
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
  v_listed  boolean;
  v_mine    int;
  a_pts     int[];
  a_pacer   boolean[];
  a_uid     uuid[];
  v_n       int;
  v_now     int;
  v_place   int;
  v_pts     int;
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
  select exists (select 1 from f where f.user_id = p_user and not f.pacer),
         (select f.listed from f where f.user_id = p_user and not f.pacer),
         (select f.points from f where f.user_id = p_user and not f.pacer),
         (select array_agg(o.points  order by o.points desc, o.pacer, o.user_id) from o),
         (select array_agg(o.pacer   order by o.points desc, o.pacer, o.user_id) from o),
         (select array_agg(o.user_id order by o.points desc, o.pacer, o.user_id) from o)
    into v_in, v_listed, v_mine, a_pts, a_pacer, a_uid;

  if not v_in then
    raise exception 'they aren''t in this round (not joined, excluded, or a demo account)' using errcode = 'P0001';
  end if;
  if not v_listed then
    raise exception 'they''re hidden from leaderboards, so they have no place to move' using errcode = 'P0001';
  end if;

  v_n := coalesce(cardinality(a_pts), 0);
  -- Where they are now: everyone ahead of them, plus one.
  select count(*)::int + 1 into v_now
    from unnest(a_pts, a_pacer, a_uid) as o(points, pacer, user_id)
   where o.points > v_mine or (o.points = v_mine and not o.pacer and o.user_id < p_user);

  v_place := greatest(1, least(coalesce(p_place, v_now), v_n + 1));
  v_pts := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_now, v_place);

  if v_pts is null then
    -- The nearest open place above and below.
    while (v_up is null and v_place - v_k >= 1) or (v_dn is null and v_place + v_k <= v_n + 1) loop
      if v_up is null and v_place - v_k >= 1 then
        v_try := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_now, v_place - v_k);
        if v_try is not null then
          v_up := v_place - v_k;
          v_opts := v_opts || jsonb_build_object('place', v_up, 'points', v_try, 'delta', v_try - v_mine);
        end if;
      end if;
      if v_dn is null and v_place + v_k <= v_n + 1 then
        v_try := public._series_place_points(a_pts, a_pacer, a_uid, v_mine, p_user, v_now, v_place + v_k);
        if v_try is not null then
          v_dn := v_place + v_k;
          v_opts := v_opts || jsonb_build_object('place', v_dn, 'points', v_try, 'delta', v_try - v_mine);
        end if;
      end if;
      v_k := v_k + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'members_only', p_members_only,
    'from', v_now,
    'place', v_place,
    'of', v_n + 1,
    'points_now', v_mine,
    'ok', v_pts is not null,
    'points', v_pts,
    'delta', v_pts - v_mine,
    'ahead', case when v_place > 1 then jsonb_build_object('points', a_pts[v_place - 1], 'pacer', a_pacer[v_place - 1]) end,
    'behind', case when v_place <= v_n then jsonb_build_object('points', a_pts[v_place], 'pacer', a_pacer[v_place]) end,
    'options', v_opts
  );
end;
$$;

revoke all on function public.admin_series_adjust(text, uuid, integer, date, text, text, boolean) from public, anon;
revoke all on function public.admin_series_remove_adjustment(uuid, text) from public, anon;
revoke all on function public.admin_series_adjustments(text, uuid) from public, anon;
revoke all on function public.admin_series_member(text, uuid) from public, anon;
revoke all on function public.admin_series_points_for_place(text, uuid, integer, boolean) from public, anon;
grant execute on function public.admin_series_adjust(text, uuid, integer, date, text, text, boolean) to authenticated;
grant execute on function public.admin_series_remove_adjustment(uuid, text) to authenticated;
grant execute on function public.admin_series_adjustments(text, uuid) to authenticated;
grant execute on function public.admin_series_member(text, uuid) to authenticated;
grant execute on function public.admin_series_points_for_place(text, uuid, integer, boolean) to authenticated;
