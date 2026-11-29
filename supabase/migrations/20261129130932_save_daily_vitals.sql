-- save_daily_vitals: the phone's daily resting HR / HRV row, written or updated.
--
-- Why: lib/health/dailyVitals.ts writes one 'daily' health_snapshots row per
-- day from Apple Health / Health Connect, and was built insert-only (users
-- have no UPDATE policy): when a day's numbers changed it inserted a newer
-- row. health_snapshots_daily_vitals_day_uidx (20260827120000) then made the
-- table one row per user, source and UTC day, so every one of those rewrites
-- has been refused with 23505 since: 36 a day by 2026-11-29, and the Body tab
-- kept whatever the first sync of the day happened to read.
--
-- This is the write the client needed: insert the day's row, or update the
-- caller's own row for that day. It can touch nothing else: the caller's
-- user_id, a phone source, activity_type 'daily', no session.
--
-- The index keys on the UTC date, the phone on its local day (a past day is
-- stamped 23:59 local). West of UTC those can disagree: Saturday 23:59 in New
-- York is Sunday in UTC, the same UTC date as Sunday morning's row. So the
-- update only applies when both stamps fall on the same LOCAL day
-- (p_tz_offset_min, minutes east of UTC); otherwise the row is left alone and
-- false is returned, which is what the unique index did to that write before.

create or replace function public.save_daily_vitals(
  p_source        text,
  p_recorded_at   timestamptz,
  p_hr_resting    integer,
  p_extras        jsonb,
  p_tz_offset_min integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_offset interval := make_interval(mins => greatest(-840, least(840, coalesce(p_tz_offset_min, 0))));
  v_rows   integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_source is null or p_source not in ('healthkit', 'health_connect') then
    raise exception 'unsupported source' using errcode = '22023';
  end if;
  if p_recorded_at is null
     or p_recorded_at > now() + interval '1 day'
     or p_recorded_at < now() - interval '30 days' then
    raise exception 'recorded_at out of range' using errcode = '22023';
  end if;
  if p_hr_resting is not null and (p_hr_resting < 25 or p_hr_resting > 150) then
    raise exception 'hr_resting out of range' using errcode = '22023';
  end if;
  if p_extras is not null and (jsonb_typeof(p_extras) <> 'object' or pg_column_size(p_extras) > 2048) then
    raise exception 'bad extras' using errcode = '22023';
  end if;

  insert into public.health_snapshots as hs
    (user_id, source, activity_type, session_id, recorded_at, hr_resting, extras)
  values
    (v_uid, p_source, 'daily', null, p_recorded_at, p_hr_resting, p_extras)
  on conflict (user_id, source, (timezone('UTC', recorded_at)::date))
    where activity_type = 'daily' and session_id is null
  do update set
    hr_resting  = coalesce(excluded.hr_resting, hs.hr_resting),
    extras      = coalesce(hs.extras, '{}'::jsonb) || coalesce(excluded.extras, '{}'::jsonb),
    recorded_at = greatest(hs.recorded_at, excluded.recorded_at)
  where (timezone('UTC', hs.recorded_at) + v_offset)::date
      = (timezone('UTC', excluded.recorded_at) + v_offset)::date;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.save_daily_vitals(text, timestamptz, integer, jsonb, integer) from public, anon;
grant execute on function public.save_daily_vitals(text, timestamptz, integer, jsonb, integer) to authenticated;
