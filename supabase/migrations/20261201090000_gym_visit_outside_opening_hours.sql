-- Gym visits that start while the venue is closed (2026-12-01).
--
-- Field 2026-11-26 → 12-01, Abstract Bodyworks Newbury: one member, the ONLY
-- member ever to check in there, logged 28 visits in 30 days and was paid for 22
-- — Saturdays, Sundays, Mondays and midnights at a studio whose listed hours are
-- Tue/Wed/Fri 08:00–15:00. Every precise fix put the phone 6–13 m from the pin,
-- all night. The geofence did exactly its job: the phone WAS at the pin. Nothing
-- in the visit engine asks whether the venue was open, so a member who lives or
-- works at a listed address earns gym credit from home.
--
-- Backtest, last 30 days, 442 visits, 30 min slack: 47 start outside listed
-- hours. 28 are that member. The other 19 are mostly unclaimed walk-pasts, but
-- three claimed visits look honest (a 07:30 start at a gym listed from 09:00, a
-- PT studio on a day it lists as closed) — imported hours are not reliable
-- enough to REFUSE credit on. Hence the policy here is "flag, never block",
-- the same contract as claim-points' unproven_duration audit (11d):
--
--   gym_hours_check = 'off'   nothing
--                   = 'log'   (default) an `outside_hours` visit event at check-in,
--                             and an OUTSIDE HOURS badge on Live Ops
--                   = 'flag'  'log', plus the claimed session is flagged
--                             `outside_hours` into the admin review queue. The
--                             points still pay; admin-review-session reverses.
--
-- Flip with: update system_config set value = 'flag' where key = 'gym_hours_check';
--
-- No client change: everything here hangs off gym_visits triggers, so every open
-- path (open_gym_visit, _by_ticket, resume) and every claim path (claim-points,
-- the relay, confirm_gym_visit_v2's already_claimed) is covered without an OTA.

insert into system_config (key, value)
values ('gym_hours_check', 'log')
on conflict (key) do nothing;

-- ── 1. Was the venue open at this moment? ──────────────────────────────────
-- partners.opening_hours is {mon..sun: {open:"HH:MM", close:"HH:MM"} | null}.
--   true  — inside a listed window (± slack)
--   false — the listing says closed
--   null  — we cannot say: no hours, an all-null week (nobody filled it in — not
--           "closed every day"), or anything unparseable. NULL never flags.
-- A window whose close is at or before its open runs past midnight (close
-- "00:00", "02:00"); open == close is 24 h. Yesterday's window is checked too so
-- a 01:00 start at a gym open till 02:00 reads as open.
-- Timezone: every partner but two (Xàbia, Spain: +1 h, inside the slack) is UK.
create or replace function public._partner_open_at(
  p_hours jsonb,
  p_at    timestamptz,
  p_slack interval default interval '30 minutes',
  p_tz    text     default 'Europe/London'
) returns boolean
language plpgsql
immutable
set search_path to 'public'
as $$
declare
  v_local timestamp := p_at at time zone p_tz;
  v_day   date;
  v_key   text;
  v_win   jsonb;
  v_open  time;
  v_close time;
  v_start timestamp;
  v_end   timestamp;
  v_known boolean;
begin
  if p_at is null or p_hours is null or jsonb_typeof(p_hours) <> 'object' then
    return null;
  end if;
  select bool_or(jsonb_typeof(value) = 'object') into v_known from jsonb_each(p_hours);
  if not coalesce(v_known, false) then
    return null;
  end if;

  for i in 0..1 loop
    v_day := v_local::date - i;
    v_key := (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from v_day)::int + 1];
    v_win := p_hours -> v_key;
    continue when v_win is null or jsonb_typeof(v_win) <> 'object';
    begin
      v_open  := (v_win ->> 'open')::time;
      v_close := (v_win ->> 'close')::time;
    exception when others then
      return null;
    end;
    if v_open is null or v_close is null then
      return null;
    end if;
    v_start := v_day + v_open;
    v_end   := v_day + v_close;
    if v_close <= v_open then
      v_end := v_end + interval '1 day';
    end if;
    if v_local between v_start - p_slack and v_end + p_slack then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

create or replace function public._gym_hours_check_mode()
returns text
language sql
stable
set search_path to 'public'
as $$
  select coalesce(
    (select case when value in ('off', 'log', 'flag') then value end
       from system_config where key = 'gym_hours_check'),
    'log');
$$;

-- ── 2. Check-in: record it on the visit ─────────────────────────────────────
-- AFTER INSERT, so the row exists for the event FK. Best-effort by contract: a
-- broken hours check must never fail the check-in it is describing.
create or replace function public.gym_visit_note_outside_hours()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_mode  text;
  v_hours jsonb;
  v_local timestamp;
begin
  begin
    v_mode := _gym_hours_check_mode();
    if v_mode = 'off' or new.partner_id is null then
      return null;
    end if;
    select opening_hours into v_hours from partners where id = new.partner_id;
    if _partner_open_at(v_hours, new.started_at) is distinct from false then
      return null;
    end if;
    v_local := new.started_at at time zone 'Europe/London';
    insert into gym_visit_events (visit_id, user_id, event, detail)
    values (new.id, new.user_id, 'outside_hours', jsonb_build_object(
      'local_start', to_char(v_local, 'Dy YYYY-MM-DD HH24:MI'),
      'hours',       v_hours -> lower(to_char(v_local, 'dy')),
      'slack_min',   30,
      'mode',        v_mode));
  exception when others then
    raise warning 'gym_visit_note_outside_hours(%): %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists gym_visits_note_outside_hours on public.gym_visits;
create trigger gym_visits_note_outside_hours
  after insert on public.gym_visits
  for each row execute function public.gym_visit_note_outside_hours();

-- ── 3. Claim: flag the session ('flag' mode only) ───────────────────────────
-- Fires on the claimed_session_id null → set transition, whichever path made it.
-- APPENDS the reason, like claim-points 11d: flag_reason is single-valued and an
-- earlier reason (duplicate, multi_device) must not be overwritten. The re-audit
-- (reconcile_session_proof_flag) only ever removes unproven_duration, so this
-- reason survives it.
create or replace function public.gym_visit_flag_outside_hours()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_reason text;
begin
  begin
    if _gym_hours_check_mode() <> 'flag' then
      return null;
    end if;
    if not exists (
      select 1 from gym_visit_events
       where visit_id = new.id and event = 'outside_hours'
    ) then
      return null;
    end if;

    update activity_sessions a
       set flagged     = true,
           flag_reason = case
             when coalesce(a.flag_reason, '') = '' then 'outside_hours'
             else a.flag_reason || ',outside_hours'
           end
     where a.id = new.claimed_session_id
       and coalesce(a.flag_reason, '') not like '%outside_hours%'
    returning a.flag_reason into v_reason;

    if v_reason is not null then
      insert into gym_visit_events (visit_id, user_id, event, detail)
      values (new.id, new.user_id, 'hours_audit', jsonb_build_object(
        'session_id',  new.claimed_session_id,
        'flagged',     true,
        'flag_reason', v_reason));
    end if;
  exception when others then
    raise warning 'gym_visit_flag_outside_hours(%): %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists gym_visits_flag_outside_hours on public.gym_visits;
create trigger gym_visits_flag_outside_hours
  after update of claimed_session_id on public.gym_visits
  for each row
  when (old.claimed_session_id is null and new.claimed_session_id is not null)
  execute function public.gym_visit_flag_outside_hours();

revoke all on function public.gym_visit_note_outside_hours() from public, anon, authenticated;
revoke all on function public.gym_visit_flag_outside_hours() from public, anon, authenticated;
revoke all on function public._gym_hours_check_mode() from public, anon;

-- ── 4. Live Ops: an OUTSIDE HOURS badge ─────────────────────────────────────
-- Copied from 20261128083041 with one column added. The return type changes, so
-- DROP first (CREATE OR REPLACE cannot add an OUT column).
drop function if exists public.admin_liveops_board(integer, boolean, integer);

create or replace function public.admin_liveops_board(
  p_window_hours  integer default 12,
  p_include_test  boolean default false,
  p_limit         integer default 100
)
returns table (
  visit_id                uuid,
  user_id                 uuid,
  username                text,
  display_name            text,
  email                   text,
  partner_id              uuid,
  venue_name              text,
  region_id               text,
  platform                text,
  status                  text,
  started_at              timestamptz,
  checked_in_at           timestamptz,
  announced_at            timestamptz,
  claimed_at              timestamptz,
  upgraded_at             timestamptz,
  ended_at                timestamptz,
  close_reason            text,
  last_proven_at          timestamptz,
  last_confirmed_at       timestamptz,
  completed_push_at       timestamptz,
  claimed_session_id      uuid,
  last_heard_at           timestamptz,
  last_heard_kind         text,
  unanswered_nudge_streak integer,
  undrawn_push_count      integer,
  dwell_minutes           integer,
  upgrade_minutes         integer,
  is_test                 boolean,
  wake_path_missing       boolean,
  approach_live_age_s     integer,
  outside_hours           boolean
)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_excl_users    uuid[] := public.liveops_excluded_user_ids();
  v_excl_partners uuid[] := public.liveops_excluded_partner_ids();
  v_dwell         integer;
  v_upgrade       integer;
begin
  if not is_admin() then
    raise exception 'Access denied: admin only';
  end if;

  select t.dwell_minutes, t.upgrade_minutes into v_dwell, v_upgrade from public.liveops_thresholds() t;

  return query
    select
      v.id,
      v.user_id,
      p.username,
      p.display_name,
      u.email::text,
      v.partner_id,
      pt.name,
      v.region_id,
      v.platform,
      v.status,
      v.started_at,
      v.created_at,
      v.announced_at,
      v.claimed_at,
      v.upgraded_at,
      v.ended_at,
      v.close_reason,
      v.last_proven_at,
      v.last_confirmed_at,
      v.completed_push_at,
      v.claimed_session_id,
      heard.at,
      heard.kind,
      coalesce(nudge.streak, 0)::integer,
      coalesce(push.undrawn, 0)::integer,
      v_dwell,
      v_upgrade,
      (v.user_id = any(v_excl_users) or v.partner_id = any(v_excl_partners)),
      coalesce(wake.missing, false),
      appr.age_s,
      coalesce(oh.hit, false)
    from public.gym_visits v
    join public.profiles p on p.id = v.user_id
    join auth.users u      on u.id = v.user_id
    left join public.partners pt on pt.id = v.partner_id
    -- Proof of life, of any kind, from any table. Ordered union rather than
    -- greatest() so the WINNING source is named, not just the timestamp.
    left join lateral (
      select h.at, h.kind
      from (
        select max(e.created_at) as at, 'region event'::text as kind
          from public.geofence_region_events e where e.user_id = v.user_id
        union all
        select max(e.created_at), 'visit event'
          from public.gym_visit_events e where e.user_id = v.user_id
        union all
        select max(l.delivered_at), 'push displayed'
          from public.push_send_log l where l.user_id = v.user_id
        union all
        select max(t.updated_at), 'push token'
          from public.user_push_tokens t where t.user_id = v.user_id
      ) h
      where h.at is not null
      order by h.at desc
      limit 1
    ) heard on true
    -- How many of the most recent wake nudges got NO response from the device.
    -- A wake is answered when the device leaves a footprint after it: a sweep row
    -- (geofence_region_events) or a wake_received (gym_visit_events). Three in a
    -- row unanswered is the wake-starved-device signature — but the threshold
    -- itself is the client's call, so this returns the raw streak.
    left join lateral (
      select coalesce(min(x.rn) filter (where x.answered) - 1, count(*))::integer as streak
      from (
        select
          row_number() over (order by n.created_at desc) as rn,
          exists (
            select 1 from public.geofence_region_events g
            where g.user_id = v.user_id and g.event = 'sweep'
              and g.created_at > n.created_at
              and g.created_at < n.created_at + interval '5 minutes'
          ) or exists (
            select 1 from public.gym_visit_events w
            where w.visit_id = v.id and w.event = 'wake_received'
              and w.created_at > n.created_at
              and w.created_at < n.created_at + interval '5 minutes'
          ) as answered
        from public.gym_visit_events n
        where n.visit_id = v.id and n.event = 'nudge_sent'
        order by n.created_at desc
        limit 10
      ) x
    ) nudge on true
    -- Accepted by FCM, never stamped by the device, and old enough that a late
    -- receipt is no longer plausible: "sent, never drew". fence_refresh is the
    -- wake loop's own traffic and never draws a banner by design.
    left join lateral (
      select count(*)::integer as undrawn
      from public.push_send_log l
      where l.user_id = v.user_id
        and l.type <> 'fence_refresh'
        and l.status = 'accepted'
        and l.transport = 'fcm_direct'
        and l.delivered_at is null
        and l.created_at >= v.created_at - interval '5 minutes'
        and l.created_at <= coalesce(v.ended_at, now()) + interval '10 minutes'
        and l.created_at < now() - interval '5 minutes'
    ) push on true
    -- The beacon wanted to wake this device and there was nothing to wake: no push
    -- token. It logs nudge_failed ONCE per stage, so the unanswered streak above can
    -- never reach the wake-starved threshold for it — 14ab4b5b sat 12 h at streak 0.
    -- Cleared by any later nudge_sent (a token turned up).
    left join lateral (
      select true as missing
      from public.gym_visit_events f
      where f.visit_id = v.id and f.event = 'nudge_failed'
        and f.detail ->> 'reason' = 'no_tokens'
        and not exists (
          select 1 from public.gym_visit_events s
          where s.visit_id = v.id and s.event = 'nudge_sent' and s.created_at > f.created_at
        )
      limit 1
    ) wake on true
    -- The device is STILL reporting an escalated approach stream half an hour after
    -- this visit closed. approach_age_s rides every row the stream touches, so a
    -- recent one is proof the high-accuracy stream is running with nothing to check
    -- in to (8c6f02e6, 2026-11-28: 15 h).
    left join lateral (
      select max(_gym_detail_num(g.detail, 'approach_age_s'))::integer as age_s
      from public.geofence_region_events g
      where v.ended_at is not null
        and g.user_id = v.user_id
        and g.created_at > v.ended_at + interval '30 minutes'
        and g.created_at > now() - interval '30 minutes'
        and g.detail ? 'approach_age_s'
    ) appr on true
    -- Checked in while the venue's listed hours say closed
    -- (20261201090000). The event is written at check-in by trigger.
    left join lateral (
      select true as hit
      from public.gym_visit_events o
      where o.visit_id = v.id and o.event = 'outside_hours'
      limit 1
    ) oh on true
    where (v.ended_at is null or v.ended_at > now() - make_interval(hours => greatest(p_window_hours, 1)))
      and (p_include_test
           or (not (v.user_id = any(v_excl_users)) and not (v.partner_id = any(v_excl_partners))))
    order by (v.ended_at is null) desc, coalesce(v.ended_at, v.started_at) desc
    limit greatest(least(coalesce(p_limit, 100), 500), 1);
end;
$function$;

revoke all on function public.admin_liveops_board(integer, boolean, integer) from public, anon;
grant execute on function public.admin_liveops_board(integer, boolean, integer) to authenticated;
