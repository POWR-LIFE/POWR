import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../lib/toast';
import { useAuth } from '../../App';
import { storageImage, uploadPublicImage } from '../../lib/storage';
import {
    Trophy, Rocket, CalendarDays, Gift, ListOrdered, MapPin, Bot, Medal, Plus, Save, Trash2, Search, X, Check,
    RefreshCw, AlertTriangle, ShieldCheck, UserX, UserCheck, Megaphone, ImagePlus, LoaderCircle, ChevronLeft,
    ChevronRight, Shuffle, Eye, EyeOff, Bell, ExternalLink, Ticket, Crown, Zap, Timer, Flame, Flag, Lock,
    TrendingUp, Sprout, Users, Copy, Pause, Play, Tv, KeyRound, Crosshair, SlidersHorizontal, ArrowUpDown, Undo2,
    Truck, Download,
} from 'lucide-react';
import { newScreenKey, seriesScreenUrl } from '../../../../shared/seriesScreen.ts';

/*
 * The Series, run from here, season by season: the launch switch, seasons and
 * their monthly rounds, prizes, the board (with pacers marked), cities, pacers,
 * the results, and the Series screen for TVs (one link for every TV).
 *
 * Server side: supabase/migrations/20261020150000_autumn_series.sql,
 * 20261022120000_series_pacers_and_cities.sql, 20261022150000_series_admin.sql.
 * Rounds, prizes and pacers are written straight to their tables (admin RLS);
 * everything that has to stay consistent (results, exclusions, a member's city)
 * goes through an admin_series_* function. Every write lands in the audit log.
 *
 * Pacers fill the board until real members do. They are never in a prize: the
 * board caps them under the real #3 and every result is drawn from members only.
 */

const logAction = async (adminId, action, targetType, targetId, metadata = {}) => {
    await supabase.from('admin_audit_log').insert({ admin_id: adminId, action, target_type: targetType, target_id: targetId, metadata });
};

const ACCENT = '#E8D200';
const SCREEN_KEYS = ['series_screen', 'series_screen_key', 'series_screen_city'];
const TABS = [
    { key: 'overview', label: 'Overview', icon: Rocket },
    { key: 'rounds', label: 'Seasons', icon: CalendarDays },
    { key: 'prizes', label: 'Prizes', icon: Gift },
    { key: 'bounties', label: 'Bounties', icon: Crosshair },
    { key: 'moments', label: 'Moments', icon: Zap },
    { key: 'board', label: 'Board', icon: ListOrdered },
    { key: 'cities', label: 'Cities', icon: MapPin },
    { key: 'pacers', label: 'Pacers', icon: Bot },
    { key: 'results', label: 'Results', icon: Medal },
    { key: 'delivery', label: 'Delivery', icon: Truck },
    { key: 'screens', label: 'Screens', icon: Tv },
];

// ── Dates: rounds run London midnight to London midnight ─────────────────────

const LONDON = 'Europe/London';
/** 'YYYY-MM-DD' of an instant in London. */
const londonDay = (iso) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: LONDON, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
    const get = (t) => parts.find(p => p.type === t)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
};
const addDays = (day, n) => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};
/** The last day of a round (ends_at is the London midnight after it). */
const lastDay = (endsAt) => addDays(londonDay(endsAt), -1);
// Plain dates ('2027-01-01'); anything longer is cut to its date.
const fmtDay = (day) => new Date(`${String(day).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: LONDON }) : '—');
const fmtN = (n) => (n == null ? '—' : Number(n).toLocaleString('en-GB'));

// What's still to do on a round that has ended (the banner at the top).
const UNSETTLED_NOTE = {
    none: 'its results aren’t settled. Members are waiting on the winners: settle, check, confirm and announce.',
    provisional: 'its results are drawn but not confirmed. Check them, then confirm and announce.',
    confirmed: 'its results are confirmed but not announced, so members can’t see the winners yet.',
};

function roundState(r, now = Date.now()) {
    const s = new Date(r.starts_at).getTime();
    const e = new Date(r.ends_at).getTime();
    const days = Math.round((e - s) / 86_400_000);
    if (now < s) return { key: 'upcoming', label: 'Upcoming', color: '#3B82F6', days };
    if (now < e) {
        const day = Math.min(days, Math.floor((now - s) / 86_400_000) + 1);
        return { key: 'running', label: `Running · day ${day} of ${days}`, color: '#10B981', days, day };
    }
    return { key: 'ended', label: 'Ended', color: '#6B7280', days };
}

/** Which round to open first: the one running, else the next, else the latest. */
function pickDefault(rounds) {
    const now = Date.now();
    return rounds.find(r => roundState(r, now).key === 'running')
        ?? [...rounds].filter(r => roundState(r, now).key === 'upcoming').sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0]
        ?? [...rounds].sort((a, b) => b.ends_at.localeCompare(a.ends_at))[0]
        ?? null;
}

// ── Small parts ──────────────────────────────────────────────────────────────

const card = 'bg-white border border-[#E6E6E1] rounded-3xl';
const input = 'h-10 px-3.5 bg-[#F4F4F1] border border-[#E6E6E1] rounded-xl text-sm text-[#1A1A1A] outline-none focus:border-[#B8A800]/50 transition-all';
const btn = 'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl whitespace-nowrap text-[10.5px] font-bold uppercase tracking-[0.18em] transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const btnQuiet = `${btn} bg-[#F4F4F1] border border-[#E6E6E1] text-[#555555] hover:text-[#1A1A1A] hover:border-[#D8D8D2]`;
const btnGold = `${btn} bg-[#E8D200] text-[#080808] hover:brightness-95`;
const btnDanger = `${btn} bg-white border border-[#F43F5E]/30 text-[#E11D48] hover:bg-[#FFF1F2]`;

function Section({ title, right, children, blurb }) {
    return (
        <section className="mb-10">
            <div className="flex items-end justify-between gap-4 mb-4 px-1">
                <div>
                    <h2 className="text-lg font-bold text-[#1A1A1A] tracking-tight">{title}</h2>
                    {blurb && <p className="text-[12.5px] text-[#888888] leading-snug mt-1 max-w-3xl">{blurb}</p>}
                </div>
                {right}
            </div>
            {children}
        </section>
    );
}

function Stat({ label, value, sub, tone }) {
    return (
        <div className={`${card} px-6 py-5`}>
            <div className="text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999] mb-2">{label}</div>
            <div className="text-3xl font-light tracking-tight tabular-nums" style={{ color: tone ?? '#1A1A1A' }}>{value}</div>
            {sub && <div className="text-[11.5px] text-[#888888] mt-1.5 leading-snug">{sub}</div>}
        </div>
    );
}

function Pill({ color, children }) {
    return (
        <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-[9.5px] font-black uppercase tracking-[0.18em]"
            style={{ background: `${color}14`, color, border: `1px solid ${color}33` }}>
            {children}
        </span>
    );
}

function Field({ label, hint, children }) {
    return (
        <label className="flex flex-col gap-1.5">
            <span className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999]">{label}</span>
            {children}
            {hint && <span className="text-[11px] text-[#999999] leading-snug">{hint}</span>}
        </label>
    );
}

function Empty({ icon: Icon, text }) {
    return (
        <div className={`${card} p-14 text-center`}>
            <Icon size={34} className="mx-auto text-[#CCCCCC] mb-4" />
            <p className="text-[11px] uppercase tracking-[0.3em] text-[#888888] font-black">{text}</p>
        </div>
    );
}

function Loading() {
    return (
        <div className={`${card} flex items-center justify-center py-20`}>
            <div className="w-9 h-9 border-2 border-[#E8D200]/25 border-t-[#B8A800] rounded-full animate-spin" />
        </div>
    );
}

/** A small modal that asks for a reason (or just a yes) before a write. */
function Confirm({ open, title, body, reasonLabel, confirmLabel, danger, onCancel, onConfirm, extra }) {
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { if (open) { setReason(''); setBusy(false); } }, [open]);
    if (!open) return null;
    const needsReason = !!reasonLabel;
    const go = async () => {
        if (needsReason && reason.trim().length < 3) return;
        setBusy(true);
        try { await onConfirm(reason.trim()); } finally { setBusy(false); }
    };
    return (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6" onClick={onCancel}>
            <div className={`${card} w-full max-w-md p-7 shadow-2xl`} onClick={e => e.stopPropagation()}>
                <h3 className="text-xl font-bold text-[#1A1A1A] tracking-tight mb-2">{title}</h3>
                {body && <p className="text-[13px] text-[#666666] leading-relaxed mb-5">{body}</p>}
                {extra}
                {needsReason && (
                    <Field label={reasonLabel}>
                        <input autoFocus className={input} value={reason} onChange={e => setReason(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') go(); }} placeholder="Goes on the record" />
                    </Field>
                )}
                <div className="flex justify-end gap-3 mt-6">
                    <button className={btnQuiet} onClick={onCancel}>Cancel</button>
                    <button className={danger ? btnDanger : btnGold} onClick={go} disabled={busy || (needsReason && reason.trim().length < 3)}>
                        {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />} {confirmLabel ?? 'Confirm'}
                    </button>
                </div>
            </div>
        </div>
    );
}

const rpcError = (e) => e?.message?.replace(/^.*?:\s/, '') ?? 'Something went wrong';

// ── The page ─────────────────────────────────────────────────────────────────

// The look each season wears in the app (components/series/season.tsx).
const LOOKS = {
    autumn: { label: 'Autumn', colour: '#013E37' },
    winter: { label: 'Winter', colour: '#13294B' },
    spring: { label: 'Spring', colour: '#4A1E43' },
    summer: { label: 'Summer', colour: '#5A2A14' },
};
const seasonNo = (se) => `Nº ${String(se.number).padStart(2, '0')}${se.code ? ` — ${se.code}` : ''}`;
function seasonState(se, now = Date.now()) {
    const today = londonDay(new Date(now).toISOString());
    if (today < String(se.starts_on).slice(0, 10)) return { key: 'upcoming', label: 'Upcoming', color: '#3B82F6' };
    if (today <= String(se.ends_on).slice(0, 10)) return { key: 'running', label: 'On now', color: '#10B981' };
    return { key: 'ended', label: 'Ended', color: '#6B7280' };
}
const monthSpan = (se) => {
    const f = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    return `${f(se.starts_on)} – ${f(se.ends_on)}`;
};

// The Series' own push types, as the switch line under the live switch shows
// them. Each is switched in /admin/notifications.
const SERIES_PUSHES = [
    ['series_rival', '08:00 rival'],
    ['series_passed', 'Someone passed you'],
    ['series_trophy', 'Trophies'],
    ['series_prize', 'Prize address'],
];

export default function SeriesManager() {
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const tab = TABS.some(t => t.key === params.get('tab')) ? params.get('tab') : 'overview';
    const [rounds, setRounds] = useState(null);
    const [seasons, setSeasons] = useState([]);
    const [seasonsError, setSeasonsError] = useState(null);
    const [slug, setSlug] = useState(params.get('round'));
    const [seasonSlug, setSeasonSlug] = useState(params.get('season'));
    const [unsettled, setUnsettled] = useState([]); // [{ round, state }] ended rounds whose winners aren't out
    // The member the Board tab's "Bounty" picked, for the Bounties tab to open on.
    const [bountyFor, setBountyFor] = useState(null);

    // A round that has ended but whose results aren't announced yet. From the
    // day after it ends the page opens on the next round, so say it up top.
    const loadUnsettled = useCallback(async (rs) => {
        const ended = (rs ?? []).filter(r => r.published && roundState(r).key === 'ended');
        if (!ended.length) { setUnsettled([]); return; }
        const ids = ended.map(r => r.id);
        const [{ data, error }, auto] = await Promise.all([
            supabase.from('series_results').select('round_id, status, announced_at').in('round_id', ids).neq('status', 'void'),
            // Before the auto settle migration this errors: the banner just goes without it.
            supabase.from('series_auto_settle').select('round_id, status, run_at, note').in('round_id', ids),
        ]);
        if (error) { setUnsettled([]); return; }
        setUnsettled(ended.map(r => {
            const live = (data ?? []).filter(x => x.round_id === r.id);
            const state = !live.length ? 'none' : live.some(x => x.status === 'provisional') ? 'provisional'
                : live.some(x => x.announced_at) ? 'announced' : 'confirmed';
            return { round: r, state, auto: (auto.data ?? []).find(x => x.round_id === r.id) ?? null };
        }).filter(x => x.state !== 'announced'));
    }, []);

    const loadRounds = useCallback(async () => {
        const [r, se] = await Promise.all([
            supabase.from('series_rounds').select('*').order('starts_at'),
            supabase.from('series_seasons').select('*').order('starts_on'),
        ]);
        if (r.error) { toast.error(r.error.message); setRounds([]); return; }
        const rs = r.data ?? [];
        const ss = se.error ? [] : (se.data ?? []);
        setSeasonsError(se.error ? se.error.message : null);
        setRounds(rs);
        setSeasons(ss);
        loadUnsettled(rs);
        const pick = (prev) => (prev && rs.some(x => x.slug === prev) ? prev : pickDefault(rs)?.slug ?? null);
        setSlug(prev => {
            const next = pick(prev);
            const owner = rs.find(x => x.slug === next)?.season_id;
            setSeasonSlug(sp => (sp && ss.some(x => x.slug === sp) ? sp : ss.find(x => x.id === owner)?.slug ?? ss[0]?.slug ?? null));
            return next;
        });
    }, [toast, loadUnsettled]);
    useEffect(() => { loadRounds(); }, [loadRounds]);

    const season = seasons.find(x => x.slug === seasonSlug) ?? null;
    const shownRounds = (rounds ?? []).filter(r => (season ? r.season_id === season.id : true));
    const round = rounds?.find(r => r.slug === slug) ?? null;
    const go = (patch) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => (v == null ? next.delete(k) : next.set(k, v)));
        setParams(next, { replace: true });
    };
    const pickRound = (s) => { setSlug(s); go({ round: s }); };
    const openResults = (r) => {
        const se = seasons.find(x => x.id === r.season_id);
        if (se) setSeasonSlug(se.slug);
        setSlug(r.slug);
        go({ season: se?.slug ?? null, round: r.slug, tab: 'results' });
    };
    const pickSeason = (se) => {
        setSeasonSlug(se.slug);
        const inIt = (rounds ?? []).filter(r => r.season_id === se.id);
        const first = pickDefault(inIt)?.slug ?? null;
        setSlug(first);
        go({ season: se.slug, round: first });
    };

    return (
        <div className="max-w-[1200px]">
            <div className="mb-8">
                <div className="flex items-center gap-3 mb-6">
                    <div className="h-[1px] w-12" style={{ background: ACCENT }} />
                    <span className="text-[10px] uppercase tracking-[0.5em] text-[#B8A800] font-black">Live Ops / League</span>
                </div>
                <h1 className="text-6xl font-light tracking-tighter text-[#1A1A1A] mb-4">Series</h1>
                <p className="text-[#666666] text-sm max-w-2xl leading-relaxed">
                    The League tab, season by season: Autumn, Winter, Spring and Summer, each with its monthly rounds,
                    prizes, board and winners. The app wears the season that’s on. Pacers fill the board until members
                    do and are never in a prize.
                </p>
            </div>

            {seasonsError && (
                <div className="mb-6 px-5 py-4 rounded-2xl border border-[#F43F5E]/30 bg-[#FFF1F2] text-[13px] text-[#BE123C]">
                    Couldn’t load the seasons ({seasonsError}). If the seasons migration was just applied, reload the page.
                </div>
            )}
            {unsettled.filter(u => !(tab === 'results' && u.round.slug === slug)).map(({ round: r, state, auto }) => (
                <div key={r.id} className="mb-6 flex items-center justify-between gap-4 px-5 py-4 rounded-2xl border border-[#F97316]/30 bg-[#FFF7ED] text-[13px] text-[#9A3412]">
                    <span className="flex items-center gap-2.5">
                        <AlertTriangle size={15} className="shrink-0" />
                        <span>
                            <b>{seasons.find(x => x.id === r.season_id)?.name ?? 'The Series'} · {r.name}</b> finished on {fmtDay(lastDay(r.ends_at))}: {UNSETTLED_NOTE[state]}
                            {auto?.status === 'scheduled' && <> It settles itself at <b>{fmtWhen(auto.run_at)}</b>.</>}
                            {['held', 'failed'].includes(auto?.status) && <> Auto settle {auto.status === 'held' ? 'is waiting for you' : 'failed'}: {auto.note}.</>}
                        </span>
                    </span>
                    <button className={btnGold} data-leaves-prizes onClick={() => openResults(r)}><Medal size={13} /> Open Results</button>
                </div>
            ))}
            {seasons.length > 0 && (
                <div className="mb-3 flex items-center gap-2 flex-wrap">
                    {seasons.map(se => {
                        const st = seasonState(se);
                        const on = se.slug === seasonSlug;
                        return (
                            <button key={se.id} data-leaves-prizes={on ? undefined : true} onClick={() => pickSeason(se)}
                                className={`flex items-center gap-3 h-14 pl-2 pr-4 rounded-2xl border text-left transition-all ${on ? 'bg-[#1A1A1A] border-[#1A1A1A] text-white' : 'bg-white border-[#E6E6E1] text-[#555555] hover:border-[#D8D8D2]'}`}>
                                <span className="w-10 h-10 rounded-xl shrink-0" style={{ background: LOOKS[se.look]?.colour ?? '#333' }} />
                                <span>
                                    <span className="block text-[12.5px] font-bold leading-none mb-1.5">
                                        {se.name}{!se.published && <span className="ml-1.5 text-[9px] font-black tracking-[0.15em] text-[#F97316]">DRAFT</span>}
                                    </span>
                                    <span className={`block text-[9.5px] font-black uppercase tracking-[0.16em] leading-none ${on ? 'text-white/60' : ''}`} style={on ? undefined : { color: st.color }}>
                                        {seasonNo(se)} · {monthSpan(se)}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
            {shownRounds.length > 0 && (
                <div className="mb-8 flex items-center gap-1.5 flex-wrap">
                    <span className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#AAAAAA] mr-2">Round</span>
                    {shownRounds.map(r => {
                        const st = roundState(r);
                        const on = r.slug === slug;
                        return (
                            <button key={r.id} data-leaves-prizes={on ? undefined : true} onClick={() => pickRound(r.slug)}
                                className={`h-8 px-3 rounded-full border text-[11px] font-semibold transition-all ${on ? 'bg-[#E8D200] border-[#E8D200] text-[#080808]' : 'bg-white border-[#E6E6E1] text-[#555555] hover:border-[#D8D8D2]'}`}>
                                {r.name} · {fmtDay(londonDay(r.starts_at))}
                                {!r.published ? <span className="ml-1.5 text-[8.5px] font-black tracking-[0.12em] text-[#F97316]">DRAFT</span>
                                    : st.key === 'running' ? <span className="ml-1.5 text-[8.5px] font-black tracking-[0.12em] text-[#10B981]">ON</span> : null}
                            </button>
                        );
                    })}
                </div>
            )}

            <div className="flex items-center gap-1.5 mb-10 border-b border-[#E6E6E1] overflow-x-auto">
                {TABS.map(t => {
                    const on = t.key === tab;
                    return (
                        <button key={t.key} data-leaves-prizes={on ? undefined : true} onClick={() => go({ tab: t.key })}
                            className={`flex items-center gap-2 h-11 px-3 -mb-px border-b-2 text-[11px] font-bold uppercase tracking-[0.16em] whitespace-nowrap transition-all ${on ? 'border-[#B8A800] text-[#1A1A1A]' : 'border-transparent text-[#AAAAAA] hover:text-[#555555]'}`}>
                            <t.icon size={14} strokeWidth={on ? 2.4 : 1.8} /> {t.label}
                        </button>
                    );
                })}
            </div>

            {rounds === null ? <Loading /> : (
                <>
                    {tab === 'overview' && <OverviewTab round={round} season={seasons.find(x => x.id === round?.season_id) ?? season} />}
                    {tab === 'rounds' && <SeasonsTab seasons={seasons} rounds={rounds} focus={season}
                        onSaved={(s) => { loadRounds(); if (s) pickRound(s); }} />}
                    {tab === 'screens' && <ScreensTab />}
                    {tab !== 'overview' && tab !== 'rounds' && tab !== 'screens' && !round && <Empty icon={CalendarDays} text="Pick a round, or add one on Seasons" />}
                    {tab === 'prizes' && round && <PrizesTab key={round.id} round={round} />}
                    {tab === 'moments' && round && <MomentsTab key={round.id} round={round} />}
                    {tab === 'bounties' && round && <BountiesTab key={round.id} round={round} preset={bountyFor} onPresetUsed={() => setBountyFor(null)} />}
                    {tab === 'board' && round && <BoardTab key={round.id} round={round} onBounty={(m) => { setBountyFor(m); go({ tab: 'bounties' }); }} />}
                    {tab === 'cities' && round && <CitiesTab key={round.id} round={round} />}
                    {tab === 'pacers' && round && <PacersTab key={round.id} round={round} />}
                    {tab === 'results' && round && <ResultsTab key={round.id} round={round} onChanged={() => loadUnsettled(rounds)} />}
                    {tab === 'delivery' && round && <DeliveryTab key={round.id} round={round} />}
                </>
            )}
        </div>
    );
}

// ── Overview ─────────────────────────────────────────────────────────────────

const LIVE_MODES = [
    { key: 'off', label: 'Off', note: 'Nobody sees the Series. The League tab is as it was.' },
    { key: 'testers', label: 'Testers', note: 'Admins and the member IDs below see it, and only they get its pushes.' },
    { key: 'on', label: 'On', note: 'Every member sees the Series and gets its pushes.' },
];

function OverviewTab({ round, season }) {
    const toast = useToast();
    const { user } = useAuth();
    const [cfg, setCfg] = useState(null);
    const [testers, setTesters] = useState('');
    const [pushes, setPushes] = useState([]);
    const [stats, setStats] = useState(null);
    const [pacers, setPacers] = useState(null);
    const [prizeCount, setPrizeCount] = useState(null);
    const [resultsState, setResultsState] = useState(null);
    const [saving, setSaving] = useState(false);
    const [confirmOn, setConfirmOn] = useState(false);

    const load = useCallback(async () => {
        const [c, n] = await Promise.all([
            supabase.from('system_config').select('key, value, updated_at').in('key', ['series_live', 'series_testers']),
            supabase.from('notification_config').select('type, enabled').in('type', SERIES_PUSHES.map(([t]) => t)),
        ]);
        const map = Object.fromEntries((c.data ?? []).map(r => [r.key, r]));
        setCfg(map);
        setTesters(map.series_testers?.value ?? '');
        setPushes(n.data ?? []);
        if (round) {
            const [s, p, pr, rs] = await Promise.all([
                supabase.rpc('admin_series_round_stats', { p_slug: round.slug }),
                supabase.rpc('admin_series_pacers', { p_slug: round.slug }),
                supabase.from('series_prizes').select('id', { count: 'exact', head: true }).eq('round_id', round.id),
                supabase.from('series_results').select('status, announced_at').eq('round_id', round.id).neq('status', 'void'),
            ]);
            setStats(s.data ?? null);
            setPacers(p.data ?? null);
            setPrizeCount(pr.count ?? 0);
            const live = rs.data ?? [];
            setResultsState(!live.length ? 'none' : live.some(r => r.status === 'provisional') ? 'provisional'
                : live.some(r => r.announced_at) ? 'announced' : 'confirmed');
        }
    }, [round]);
    useEffect(() => { load(); }, [load]);

    const live = cfg?.series_live?.value ?? 'off';
    const setLive = async (value) => {
        setSaving(true);
        const { error } = await supabase.from('system_config')
            .update({ value, updated_at: new Date().toISOString(), updated_by: user.id }).eq('key', 'series_live');
        setSaving(false);
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, 'config_update', 'system_config', 'series_live', { old_value: live, new_value: value });
        toast.success(`Series ${value === 'on' ? 'on for everyone' : value === 'testers' ? 'on for testers' : 'off'}`);
        load();
    };
    const saveTesters = async () => {
        const clean = testers.split(/[\s,]+/).filter(Boolean).join(',');
        const bad = clean.split(',').filter(x => x && !/^[0-9a-f-]{36}$/i.test(x));
        if (bad.length) { toast.error(`Not a user id: ${bad[0]}`); return; }
        const { error } = await supabase.from('system_config')
            .update({ value: clean, updated_at: new Date().toISOString(), updated_by: user.id }).eq('key', 'series_testers');
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, 'config_update', 'system_config', 'series_testers', { new_value: clean });
        toast.success('Testers saved');
        load();
    };

    if (!cfg) return <Loading />;
    const st = round ? roundState(round) : null;
    // The leader is always a real member (20261115120000): a pacer may sit at #2 or #3 on a quiet start.
    const safe = pacers && (pacers.top_pacer == null || pacers.real_first == null || pacers.top_pacer < pacers.real_first || pacers.top_pacer === 0);
    const noConfig = !cfg.series_live;

    return (
        <>
            <Section title="Launch" blurb="Who sees the Series in the app. Its pushes follow the same switch.">
                {noConfig ? (
                    <div className={`${card} p-6 text-[13px] text-[#E11D48]`}>series_live isn’t in System Config yet: the Series migrations haven’t been applied.</div>
                ) : (
                    <div className={`${card} p-6`}>
                        <div className="flex flex-wrap items-start gap-3 mb-5">
                            {LIVE_MODES.map(m => {
                                const on = m.key === live;
                                return (
                                    <button key={m.key} disabled={saving || on}
                                        onClick={() => (m.key === 'on' ? setConfirmOn(true) : setLive(m.key))}
                                        className={`w-[220px] text-left p-4 rounded-2xl border transition-all ${on ? 'border-[#B8A800] bg-[#E8D200]/10' : 'border-[#E6E6E1] hover:border-[#D8D8D2]'}`}>
                                        <div className="flex items-center gap-2 mb-1.5">
                                            <span className={`w-2 h-2 rounded-full ${on ? 'bg-[#10B981]' : 'bg-[#DDDDDD]'}`} />
                                            <span className="text-[13px] font-bold text-[#1A1A1A]">{m.label}</span>
                                        </div>
                                        <p className="text-[11.5px] text-[#888888] leading-snug">{m.note}</p>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="flex items-end gap-3 max-w-3xl">
                            <div className="flex-1">
                                <Field label="Testers (user ids, comma separated)" hint="Used while the switch is on Testers. Admins always count as testers.">
                                    <input className={`${input} font-mono text-[12px]`} value={testers} onChange={e => setTesters(e.target.value)} />
                                </Field>
                            </div>
                            <button className={btnQuiet} onClick={saveTesters} disabled={testers === (cfg.series_testers?.value ?? '')}><Save size={13} /> Save</button>
                        </div>
                        <div className="mt-5 pt-5 border-t border-[#F0F0EC] flex items-center gap-6 flex-wrap text-[12px] text-[#666666]">
                            <span className="flex items-center gap-2"><Bell size={14} className="text-[#999999]" /> Pushes:</span>
                            {SERIES_PUSHES.map(([t, label]) => {
                                const row = pushes.find(p => p.type === t);
                                return (
                                    <span key={t} className="flex items-center gap-2">
                                        <span className={`w-2 h-2 rounded-full ${row?.enabled ? 'bg-[#10B981]' : 'bg-[#DDDDDD]'}`} />
                                        {label} · {row ? (row.enabled ? 'on' : 'off') : 'missing'}
                                    </span>
                                );
                            })}
                            <Link to="/admin/notifications" className="inline-flex items-center gap-1.5 text-[#8a7600] font-semibold hover:underline">
                                Switch in Notifications <ExternalLink size={12} />
                            </Link>
                        </div>
                    </div>
                )}
            </Section>

            {round ? (
                <>
                    <Section title={`${season ? `${season.name} · ` : ''}${round.name} · ${fmtDay(londonDay(round.starts_at))} – ${fmtDay(lastDay(round.ends_at))}`}
                        right={<div className="flex items-center gap-2">
                            {!round.published && <Pill color="#F97316">Draft · hidden from the app</Pill>}
                            <Pill color={st.color}>{st.label}</Pill>
                        </div>}>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            {/* Members join the Series (20261027120000); before that everyone was in. */}
                            {stats?.joined != null
                                ? <Stat label="Joined" value={fmtN(stats.joined)} sub={`${fmtN(stats.entrants)} shown on the board · ${fmtN(stats.moved)} have moved`} />
                                : <Stat label="Members" value={fmtN(stats?.entrants)} sub={`${fmtN(stats?.moved)} have moved this round`} />}
                            <Stat label="On the board" value={fmtN(stats?.board_total)} sub={`${fmtN(stats?.pacers_on_board)} of them pacers`} />
                            <Stat label="In The Draw" value={fmtN(stats?.in_the_draw)} sub={`logged ${round.draw_days}+ days · avg ${stats?.avg_days_logged ?? '—'} days`} />
                            <Stat label="Came back" value={fmtN(stats?.came_back)} sub={`moved in week 1 and again after · ${fmtN(stats?.week1_movers)} in week 1`} />
                        </div>
                    </Section>
                    <Section title="Prize safety" blurb="The leader is always a real member. Pacers stay under the real #3, or on a quiet start under the leader up to 20 points, so one can sit at #2 or #3 until the real #3 catches up. Every result is drawn from members only.">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <Stat label="Highest pacer" value={fmtN(pacers?.top_pacer)} sub={`real #1 on ${fmtN(pacers?.real_first)} · #3 on ${fmtN(pacers?.real_third)} · ceiling ${fmtN(pacers?.pacer_ceiling)}`}
                                tone={safe ? '#10B981' : '#E11D48'} />
                            <Stat label="Pacers seated" value={fmtN(pacers?.seated)} sub={`board of ${fmtN(pacers?.size)} − ${fmtN(pacers?.members)} members`} />
                            <Stat label="Prizes set" value={fmtN(prizeCount)} sub={prizeCount ? 'see Prizes' : 'none yet: the app shows “to be announced”'} tone={prizeCount ? undefined : '#F97316'} />
                            <Stat label="Results"
                                value={{ none: 'Not settled', provisional: 'To check', confirmed: 'Confirmed', announced: 'Announced' }[resultsState] ?? '—'}
                                sub={{ none: st.key === 'ended' ? 'the round is over: settle it on Results' : 'settle once the round ends',
                                    provisional: 'drawn, not confirmed yet', confirmed: 'ready to announce', announced: 'winners are in the app' }[resultsState]}
                                tone={resultsState === 'provisional' || (resultsState === 'none' && st.key === 'ended') ? '#F97316' : undefined} />
                        </div>
                    </Section>
                </>
            ) : <Empty icon={CalendarDays} text="No rounds yet: plan ahead on Seasons" />}

            <Confirm open={confirmOn} title="Turn the Series on for everyone?"
                body="Every member sees the Series on the League tab and gets its pushes (where those are switched on). Check the round is published and its prizes are set."
                confirmLabel="Turn it on" onCancel={() => setConfirmOn(false)}
                onConfirm={async () => { await setLive('on'); setConfirmOn(false); }} />
        </>
    );
}

// ── Seasons and rounds ───────────────────────────────────────────────────────

const BLANK_ROUND = { name: '', slug: '', season_id: '', start: '', end: '', draw_days: 10, pacer_target: 1500, pacer_growth: 10, city_min_members: 5, city_min_cities: 3, published: false };
const BLANK_SEASON = { name: '', slug: '', look: 'winter', number: 1, code: '', start: '', end: '', published: false };
// Seasons are quarters: Jan–Mar Winter, Apr–Jun Spring, Jul–Sep Summer, Oct–Dec Autumn.
const QUARTER_LOOK = { 1: 'winter', 4: 'spring', 7: 'summer', 10: 'autumn' };
/** The season after `prev` (or the one this quarter), filled in the way Plan ahead names them. */
function nextSeason(prev, number) {
    const today = new Date().toISOString().slice(0, 10);
    const from = prev ? addDays(String(prev.ends_on).slice(0, 10), 1) : today;
    const [y, m] = from.split('-').map(Number);
    const qm = Math.floor((m - 1) / 3) * 3 + 1;
    const start = `${y}-${String(qm).padStart(2, '0')}-01`;
    const end = lastOfMonth(`${y}-${String(qm + 2).padStart(2, '0')}`);
    const look = QUARTER_LOOK[qm];
    const yy = String(y).slice(2);
    const code = look === 'winter' ? `AW${String(y - 1).slice(2)}` : look === 'autumn' ? `AW${yy}` : `SS${yy}`;
    return { ...BLANK_SEASON, look, name: `${LOOKS[look].label} Series`, slug: `${look}-${yy}`, number, code, start, end };
}
const lastOfMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

function SeasonsTab({ seasons, rounds, focus, onSaved }) {
    const toast = useToast();
    const { user } = useAuth();
    const [edit, setEdit] = useState(null);       // round form; id = editing
    const [seasonEdit, setSeasonEdit] = useState(null);
    const [busy, setBusy] = useState(false);
    const [del, setDel] = useState(null);
    const [publish, setPublish] = useState(null); // { season, on }
    const [withRounds, setWithRounds] = useState(true);
    const [plan, setPlan] = useState(null);       // { until: 'YYYY-MM', start, days }

    // ── Rounds
    const openRound = (r, season) => {
        if (r) {
            setEdit({
                id: r.id, name: r.name, slug: r.slug, season_id: r.season_id ?? '', start: londonDay(r.starts_at), end: lastDay(r.ends_at),
                draw_days: r.draw_days, pacer_target: r.pacer_target, pacer_growth: r.pacer_growth,
                city_min_members: r.city_min_members, city_min_cities: r.city_min_cities, published: r.published,
                // The invite race (20261026120000): kept to the minute unless the day is changed.
                invite: r.invite_from ? londonDay(r.invite_from) : '', inviteWas: r.invite_from ?? null,
            });
            return;
        }
        // A new round in a season: the next free month, the 1st to the 15th, the latest round's settings.
        const inIt = rounds.filter(x => x.season_id === season?.id);
        const tpl = [...rounds].sort((x, y) => y.starts_at.localeCompare(x.starts_at))[0];
        let start = season ? String(season.starts_on).slice(0, 10) : '';
        const taken = new Set(inIt.map(x => londonDay(x.starts_at).slice(0, 7)));
        const seasonEnd = season ? String(season.ends_on).slice(0, 10) : start;
        while (start && taken.has(start.slice(0, 7)) && start <= seasonEnd) start = addDays(lastOfMonth(start.slice(0, 7)), 1);
        const n = inIt.length + 1;
        setEdit({
            ...BLANK_ROUND, ...(tpl ? { draw_days: tpl.draw_days, pacer_target: tpl.pacer_target, pacer_growth: tpl.pacer_growth, city_min_members: tpl.city_min_members, city_min_cities: tpl.city_min_cities } : {}),
            season_id: season?.id ?? '', name: `Round ${String(n).padStart(2, '0')}`,
            slug: season ? `${season.slug}-r${String(n).padStart(2, '0')}` : '',
            start: start && start <= seasonEnd ? start : '', end: start && start <= seasonEnd ? addDays(start, 14) : '',
        });
    };
    const set = (patch) => setEdit(e => ({ ...e, ...patch }));
    const days = edit?.start && edit?.end ? Math.round((new Date(`${edit.end}T12:00:00Z`) - new Date(`${edit.start}T12:00:00Z`)) / 86_400_000) + 1 : null;

    const saveRound = async () => {
        const e = edit;
        if (!e.name.trim() || !/^[a-z0-9-]{3,40}$/.test(e.slug)) { toast.error('Give it a name and a slug (a-z, 0-9 and dashes)'); return; }
        if (!e.start || !e.end) { toast.error('Pick a first and last day'); return; }
        if (days < 1) { toast.error('The last day is before the first day'); return; }
        if (Number(e.draw_days) > days) { toast.error(`The Draw can’t need more than the round’s ${days} days`); return; }
        if (e.invite && e.invite >= e.start) { toast.error('The invite race has to open before the round’s first day'); return; }
        const row = {
            name: e.name.trim(), slug: e.slug, season_id: e.season_id || null,
            starts_at: `${e.start} 00:00 Europe/London`,
            ends_at: `${addDays(e.end, 1)} 00:00 Europe/London`,
            draw_days: Number(e.draw_days), pacer_target: Number(e.pacer_target), pacer_growth: Number(e.pacer_growth),
            city_min_members: Number(e.city_min_members), city_min_cities: Number(e.city_min_cities), published: !!e.published,
            invite_from: !e.invite ? null
                : e.inviteWas && londonDay(e.inviteWas) === e.invite ? e.inviteWas : `${e.invite} 00:00 Europe/London`,
        };
        setBusy(true);
        const res = e.id
            ? await supabase.from('series_rounds').update(row).eq('id', e.id).select().single()
            : await supabase.from('series_rounds').insert(row).select().single();
        setBusy(false);
        if (res.error) { toast.error(rpcError(res.error)); return; }
        await logAction(user.id, e.id ? 'series_round_update' : 'series_round_create', 'series_round', res.data.id, row);
        toast.success(e.id ? 'Round saved' : 'Round added');
        setEdit(null);
        onSaved(res.data.slug);
    };
    const removeRound = async () => {
        const { error } = await supabase.from('series_rounds').delete().eq('id', del.id);
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, 'series_round_delete', 'series_round', del.id, { slug: del.slug, name: del.name });
        toast.success('Round deleted');
        setDel(null);
        onSaved(null);
    };

    // ── Seasons
    const openSeason = (se) => setSeasonEdit(se ? {
        id: se.id, name: se.name, slug: se.slug, look: se.look, number: se.number, code: se.code ?? '',
        start: String(se.starts_on).slice(0, 10), end: String(se.ends_on).slice(0, 10), published: se.published,
    } : nextSeason([...seasons].sort((a, b) => String(b.ends_on).localeCompare(String(a.ends_on)))[0], Math.max(0, ...seasons.map(x => x.number)) + 1));
    const setS = (patch) => setSeasonEdit(e => ({ ...e, ...patch }));
    const seasonBackwards = !!(seasonEdit?.start && seasonEdit?.end && seasonEdit.end < seasonEdit.start);
    const saveSeason = async () => {
        const e = seasonEdit;
        if (!e.name.trim() || !/^[a-z0-9-]{3,40}$/.test(e.slug)) { toast.error('Give it a name and a slug (a-z, 0-9 and dashes)'); return; }
        if (!e.start || !e.end) { toast.error('Pick a first and last day'); return; }
        if (e.end < e.start) { toast.error('The last day is before the first day'); return; }
        const row = { name: e.name.trim(), slug: e.slug, look: e.look, number: Number(e.number), code: e.code.trim() || null, starts_on: e.start, ends_on: e.end };
        if (!e.id) row.published = false;
        setBusy(true);
        const res = e.id
            ? await supabase.from('series_seasons').update(row).eq('id', e.id).select().single()
            : await supabase.from('series_seasons').insert(row).select().single();
        setBusy(false);
        if (res.error) { toast.error(rpcError(res.error)); return; }
        await logAction(user.id, e.id ? 'series_season_update' : 'series_season_create', 'series_season', res.data.id, row);
        toast.success(e.id ? 'Season saved' : 'Season added as a draft');
        setSeasonEdit(null);
        onSaved(null);
    };
    const doPublish = async () => {
        const { season: se, on } = publish;
        const r1 = await supabase.from('series_seasons').update({ published: on }).eq('id', se.id);
        if (r1.error) { toast.error(rpcError(r1.error)); return; }
        let n = 0;
        if (on && withRounds) {
            const r2 = await supabase.from('series_rounds').update({ published: true }).eq('season_id', se.id).eq('published', false).select('id');
            if (r2.error) { toast.error(rpcError(r2.error)); return; }
            n = r2.data?.length ?? 0;
        }
        await logAction(user.id, on ? 'series_season_publish' : 'series_season_unpublish', 'series_season', se.id, { slug: se.slug, rounds: n });
        toast.success(on ? `${se.name} is live${n ? ` with ${n} round${n === 1 ? '' : 's'}` : ''}` : `${se.name} and its rounds are hidden`);
        setPublish(null);
        onSaved(null);
    };
    const runPlan = async () => {
        const until = lastOfMonth(plan.until);
        setBusy(true);
        const { data, error } = await supabase.rpc('admin_series_plan', { p_until: until, p_days: Number(plan.days), p_start_day: Number(plan.start) });
        setBusy(false);
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, 'series_plan', 'series_season', null, { until, ...data });
        toast.success(data.seasons || data.rounds ? `Drafted ${data.seasons} season${data.seasons === 1 ? '' : 's'} and ${data.rounds} round${data.rounds === 1 ? '' : 's'}` : 'Already planned that far');
        setPlan(null);
        onSaved(null);
    };

    const orphans = rounds.filter(r => !r.season_id);
    const ordered = focus ? [focus, ...seasons.filter(x => x.id !== focus.id)] : seasons;
    const nextYear = () => { const d = new Date(); return `${d.getUTCFullYear() + 1}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

    const RoundRow = ({ r }) => {
        const st = roundState(r);
        return (
            <div className="flex items-center gap-5 px-6 py-4 hover:bg-[#FAFAF8]">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="text-[14px] font-semibold text-[#1A1A1A]">{r.name}</span>
                        <code className="text-[10px] font-mono text-[#999999] bg-[#F4F4F1] border border-[#EAEAE5] rounded-md px-1.5 py-0.5">{r.slug}</code>
                        <Pill color={st.color}>{st.label}</Pill>
                        {r.published ? <Pill color="#10B981"><Eye size={10} /> Published</Pill> : <Pill color="#F97316"><EyeOff size={10} /> Draft</Pill>}
                    </div>
                    <p className="text-[12px] text-[#777777]">
                        {fmtDay(londonDay(r.starts_at))} – {fmtDay(lastDay(r.ends_at))} · {st.days} days · Draw needs {r.draw_days} ·
                        board {fmtN(r.pacer_target)} +{r.pacer_growth}/day · cities {r.city_min_cities} × {r.city_min_members}
                        {r.invite_from ? ` · invite race from ${fmtDay(londonDay(r.invite_from))}` : ''}
                    </p>
                </div>
                <button className={btnQuiet} onClick={() => openRound(r)}>Edit</button>
                <button className={btnDanger} onClick={() => setDel(r)} disabled={st.key !== 'upcoming'} title={st.key !== 'upcoming' ? 'Only a round that hasn’t started can be deleted' : undefined}>
                    <Trash2 size={13} />
                </button>
            </div>
        );
    };

    return (
        <>
            <Section title="Seasons" blurb="Four a year, each with a round a month: Autumn (Oct–Dec), Winter (Jan–Mar), Spring (Apr–Jun), Summer (Jul–Sep). The app wears the season that’s on: its name, colours and Nº. Drafts are invisible in the app until you publish them; a round can only go live in a published season."
                right={<div className="flex items-center gap-2">
                    <button className={btnQuiet} onClick={() => setPlan({ until: nextYear(), start: 1, days: 15 })}><CalendarDays size={13} /> Plan ahead</button>
                    <button className={btnGold} onClick={() => openSeason(null)}><Plus size={13} /> Add a season</button>
                </div>}>
                {seasons.length === 0 && orphans.length === 0 ? <Empty icon={CalendarDays} text="No seasons yet: plan ahead to draft the year" /> : (
                    <div className="space-y-5">
                        {ordered.map(se => {
                            const st = seasonState(se);
                            const its = rounds.filter(r => r.season_id === se.id);
                            const drafts = its.filter(r => !r.published).length;
                            return (
                                <div key={se.id} className={`${card} overflow-hidden ${focus?.id === se.id ? 'ring-2 ring-[#E8D200]/50' : ''}`}>
                                    <div className="flex items-center gap-5 px-6 py-5 border-b border-[#F0F0EC]">
                                        <span className="w-12 h-12 rounded-2xl shrink-0" style={{ background: LOOKS[se.look]?.colour }} title={`${LOOKS[se.look]?.label} look`} />
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2.5 mb-1 flex-wrap">
                                                <span className="text-[17px] font-bold text-[#1A1A1A] tracking-tight">{se.name}</span>
                                                <span className="text-[11px] font-black tracking-[0.12em] text-[#B8A800]">{seasonNo(se)}</span>
                                                <Pill color={st.color}>{st.label}</Pill>
                                                {se.published ? <Pill color="#10B981"><Eye size={10} /> Published</Pill> : <Pill color="#F97316"><EyeOff size={10} /> Draft</Pill>}
                                            </div>
                                            <p className="text-[12.5px] text-[#777777]">
                                                {fmtDay(se.starts_on)} – {fmtDay(se.ends_on)} · {LOOKS[se.look]?.label} look · {its.length} round{its.length === 1 ? '' : 's'}{drafts ? ` (${drafts} draft${drafts === 1 ? '' : 's'})` : ''}
                                            </p>
                                        </div>
                                        <button className={btnQuiet} onClick={() => openRound(null, se)}><Plus size={13} /> Round</button>
                                        <button className={btnQuiet} onClick={() => openSeason(se)}>Edit</button>
                                        {se.published
                                            ? <button className={btnDanger} onClick={() => setPublish({ season: se, on: false })}><EyeOff size={13} /> Unpublish</button>
                                            : <button className={btnGold} onClick={() => { setWithRounds(true); setPublish({ season: se, on: true }); }}><Eye size={13} /> Publish</button>}
                                    </div>
                                    {its.length === 0
                                        ? <div className="px-6 py-4 text-[12.5px] text-[#999999]">No rounds yet.</div>
                                        : <div className="divide-y divide-[#F4F4F1]">{its.map(r => <RoundRow key={r.id} r={r} />)}</div>}
                                </div>
                            );
                        })}
                        {orphans.length > 0 && (
                            <div className={`${card} overflow-hidden`}>
                                <div className="px-6 py-4 border-b border-[#F0F0EC] text-[12.5px] text-[#999999]">Not in a season: edit a round to put it in one.</div>
                                <div className="divide-y divide-[#F4F4F1]">{orphans.map(r => <RoundRow key={r.id} r={r} />)}</div>
                            </div>
                        )}
                    </div>
                )}
            </Section>

            {edit && (
                <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6" onClick={() => setEdit(null)}>
                    <div className={`${card} w-full max-w-2xl p-8 shadow-2xl max-h-[90vh] overflow-y-auto`} onClick={ev => ev.stopPropagation()}>
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-2xl font-bold text-[#1A1A1A] tracking-tight">{edit.id ? 'Edit round' : 'Add a round'}</h3>
                            <button className="w-9 h-9 rounded-xl hover:bg-[#F4F4F1] flex items-center justify-center" onClick={() => setEdit(null)}><X size={16} /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-5">
                            <Field label="Season" hint="Its dates have to sit inside the season">
                                <select className={input} value={edit.season_id} onChange={e => set({ season_id: e.target.value })}>
                                    <option value="">No season</option>
                                    {seasons.map(se => <option key={se.id} value={se.id}>{se.name} · {monthSpan(se)}</option>)}
                                </select>
                            </Field>
                            <Field label="Name" hint="What the app calls it: “Round 02”"><input className={input} value={edit.name} onChange={e => set({ name: e.target.value })} /></Field>
                            <Field label="Slug" hint="Never shown to members">
                                <input className={`${input} font-mono`} value={edit.slug} onChange={e => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="winter-27-r02" />
                            </Field>
                            <div />
                            <Field label="First day"><input type="date" className={input} value={edit.start} onChange={e => set({ start: e.target.value })} /></Field>
                            <Field label="Last day" hint={days > 0 ? `${days} days, ends at midnight after ${fmtDay(edit.end)}` : undefined}>
                                <input type="date" className={`${input} ${days != null && days < 1 ? 'border-[#F43F5E]/60' : ''}`} value={edit.end} onChange={e => set({ end: e.target.value })} />
                            </Field>
                            {days != null && days < 1 && <p className="col-span-2 -mt-2 text-[12px] font-semibold text-[#E11D48]">The last day ({fmtDay(edit.end)}) is before the first day ({fmtDay(edit.start)}).</p>}
                            <Field label="Days to log for The Draw"><input type="number" min={1} className={input} value={edit.draw_days} onChange={e => set({ draw_days: e.target.value })} /></Field>
                            <Field label="Invite race opens" hint="Friends who join from here until the round starts count for Squad Builder. Opens by itself when the Series goes on; empty = none.">
                                <input type="date" className={input} value={edit.invite ?? ''} onChange={e => set({ invite: e.target.value })} />
                            </Field>
                            <Field label="Board size on day 1" hint="Pacers fill the gap; it opens 1–4% under this so it’s never a round number. 0 = no pacers"><input type="number" min={0} className={input} value={edit.pacer_target} onChange={e => set({ pacer_target: e.target.value })} /></Field>
                            <Field label="Board grows by (a day)" hint="On average: each day is 40–160% of this, arriving 06:00–22:00"><input type="number" min={0} className={input} value={edit.pacer_growth} onChange={e => set({ pacer_growth: e.target.value })} /></Field>
                            <Field label="City: real members to rank"><input type="number" min={1} className={input} value={edit.city_min_members} onChange={e => set({ city_min_members: e.target.value })} /></Field>
                            <Field label="City: ranked cities to open"><input type="number" min={1} className={input} value={edit.city_min_cities} onChange={e => set({ city_min_cities: e.target.value })} /></Field>
                        </div>
                        <label className="flex items-center gap-3 mt-6 p-4 rounded-2xl bg-[#FAFAF8] border border-[#EAEAE5] cursor-pointer">
                            <input type="checkbox" checked={edit.published} onChange={e => set({ published: e.target.checked })} className="w-4 h-4 accent-[#B8A800]" />
                            <span className="text-[13px] text-[#333333]"><b>Published</b> · the app can see this round (as “next round” before it starts). Its season has to be published.</span>
                        </label>
                        <div className="flex justify-end gap-3 mt-7">
                            <button className={btnQuiet} onClick={() => setEdit(null)}>Cancel</button>
                            <button className={btnGold} onClick={saveRound} disabled={busy || (days != null && days < 1)}>{busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save</button>
                        </div>
                    </div>
                </div>
            )}

            {seasonEdit && (
                <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6" onClick={() => setSeasonEdit(null)}>
                    <div className={`${card} w-full max-w-2xl p-8 shadow-2xl max-h-[90vh] overflow-y-auto`} onClick={ev => ev.stopPropagation()}>
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-2xl font-bold text-[#1A1A1A] tracking-tight">{seasonEdit.id ? 'Edit season' : 'Add a season'}</h3>
                            <button className="w-9 h-9 rounded-xl hover:bg-[#F4F4F1] flex items-center justify-center" onClick={() => setSeasonEdit(null)}><X size={16} /></button>
                        </div>
                        <div className="grid grid-cols-2 gap-5">
                            <Field label="Name" hint="What the app calls it: “Winter Series”"><input className={input} value={seasonEdit.name} onChange={e => setS({ name: e.target.value })} /></Field>
                            <Field label="Slug" hint="Never shown to members">
                                <input className={`${input} font-mono`} value={seasonEdit.slug} onChange={e => setS({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="winter-27" />
                            </Field>
                            <div className="col-span-2">
                                <Field label="Look" hint="The colours and mark the whole app wears during the season">
                                    <div className="flex gap-2">
                                        {Object.entries(LOOKS).map(([k, l]) => (
                                            <button key={k} type="button" onClick={() => setS({ look: k })}
                                                className={`flex items-center gap-2.5 h-11 pl-1.5 pr-4 rounded-xl border transition-all ${seasonEdit.look === k ? 'border-[#B8A800] bg-[#E8D200]/10' : 'border-[#E6E6E1] hover:border-[#D8D8D2]'}`}>
                                                <span className="w-8 h-8 rounded-lg" style={{ background: l.colour }} />
                                                <span className="text-[12.5px] font-semibold text-[#1A1A1A]">{l.label}</span>
                                            </button>
                                        ))}
                                    </div>
                                </Field>
                            </div>
                            <Field label="Nº" hint={`Shown as Nº ${String(seasonEdit.number || 1).padStart(2, '0')} on the card`}><input type="number" min={1} className={input} value={seasonEdit.number} onChange={e => setS({ number: e.target.value })} /></Field>
                            <Field label="Code" hint="Beside the Nº: AW for autumn and winter, SS for spring and summer, then the year (AW26, SS27)"><input className={`${input} font-mono`} value={seasonEdit.code} onChange={e => setS({ code: e.target.value.toUpperCase() })} /></Field>
                            <Field label="First day"><input type="date" className={input} value={seasonEdit.start} onChange={e => setS({ start: e.target.value })} /></Field>
                            <Field label="Last day" hint={seasonBackwards ? undefined : seasonEdit.start && seasonEdit.end ? `${fmtDay(seasonEdit.start)} to ${fmtDay(seasonEdit.end)}` : undefined}>
                                <input type="date" className={`${input} ${seasonBackwards ? 'border-[#F43F5E]/60' : ''}`} value={seasonEdit.end} onChange={e => setS({ end: e.target.value })} />
                            </Field>
                            {seasonBackwards && <p className="col-span-2 -mt-2 text-[12px] font-semibold text-[#E11D48]">The last day ({fmtDay(seasonEdit.end)}) is before the first day ({fmtDay(seasonEdit.start)}).</p>}
                        </div>
                        {!seasonEdit.id && <p className="mt-5 text-[12px] text-[#999999]">New seasons start as drafts. Publish one from its card when its rounds are ready.</p>}
                        <div className="flex justify-end gap-3 mt-7">
                            <button className={btnQuiet} onClick={() => setSeasonEdit(null)}>Cancel</button>
                            <button className={btnGold} onClick={saveSeason} disabled={busy || seasonBackwards}>{busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save</button>
                        </div>
                    </div>
                </div>
            )}

            <Confirm open={!!plan} title="Plan ahead"
                body="Drafts every season and a round a month up to the month you pick, skipping months that already have a round. New rounds copy the latest round’s settings. Nothing reaches the app until you publish it."
                confirmLabel="Draft them" onCancel={() => setPlan(null)} onConfirm={runPlan}
                extra={plan && (
                    <div className="grid grid-cols-2 gap-3 mb-2">
                        <div className="col-span-2">
                            <Field label="Up to (the last month to plan)"><input type="month" className={`${input} w-full`} value={plan.until} onChange={e => setPlan(p => ({ ...p, until: e.target.value }))} /></Field>
                        </div>
                        <Field label="From day"><input type="number" min={1} max={28} className={input} value={plan.start} onChange={e => setPlan(p => ({ ...p, start: e.target.value }))} /></Field>
                        <Field label="For days"><input type="number" min={1} max={28} className={input} value={plan.days} onChange={e => setPlan(p => ({ ...p, days: e.target.value }))} /></Field>
                    </div>
                )} />
            <Confirm open={!!publish} danger={publish && !publish.on}
                title={publish?.on ? `Publish ${publish?.season.name}?` : `Unpublish ${publish?.season.name}?`}
                body={publish?.on
                    ? 'The app can see it: as the season that’s on, or as the next one. Check its prizes are set on each round first.'
                    : 'It and all its rounds disappear from the app. Points already scored stay where they are.'}
                confirmLabel={publish?.on ? 'Publish' : 'Unpublish'} onCancel={() => setPublish(null)} onConfirm={doPublish}
                extra={publish?.on && (
                    <label className="flex items-center gap-2.5 mb-4 text-[12.5px] text-[#555555] cursor-pointer">
                        <input type="checkbox" checked={withRounds} onChange={e => setWithRounds(e.target.checked)} className="accent-[#B8A800]" /> Publish its draft rounds too
                    </label>
                )} />
            <Confirm open={!!del} danger title={`Delete ${del?.name}?`} body="Its prizes and pacer plan go with it. Only a round that hasn’t started can be deleted."
                confirmLabel="Delete" onCancel={() => setDel(null)} onConfirm={removeRound} />
        </>
    );
}

// ── Prizes ───────────────────────────────────────────────────────────────────

// One prize each: settling gives the places, then these in this order, passing
// over anyone who already holds a prize; Every Move Counts and the top city are
// drawn last from whoever's left (20261027150000). The kinds are the server's
// keys, older than the names.
const NAMED_KINDS = [
    { kind: 'patient_zero', title: 'Squad Builder', icon: Users, blurb: 'Most friends who joined with their code in the invite race or during The Plague (the whole round if neither) and logged a verified workout before the end.', unit: (n) => `${n} friend${n === 1 ? '' : 's'}` },
    { kind: 'hot_streak', title: 'Unbreakable', icon: Flame, blurb: 'Most days in a row with a paying session.', unit: (n) => `${n} days in a row` },
    { kind: 'biggest_mover', title: 'Level Up', icon: TrendingUp, blurb: 'Most places climbed from the end of day 3 to the finish (members only).', unit: (n) => `▲${n} places` },
    { kind: 'rookie', title: 'Rookie of the Series', icon: Sprout, blurb: 'Most Series points among members new to POWR: an account made in the 30 days before the round, or during it.', unit: (n) => `${n} pts` },
];
// The places' names: gold, silver, bronze.
const PLACE_NAMES = ['Champion', 'Contender', 'Challenger'];
const PRIZE_KINDS = [
    ...NAMED_KINDS.map(k => ({ ...k, many: false })),
    { kind: 'draw', title: 'Every Move Counts', icon: Ticket, blurb: 'Drawn at random from everyone who logged enough days and holds no other prize.', many: true },
    { kind: 'city', title: 'Top city', icon: MapPin, blurb: 'Parked until the city game opens: only paid when set. Drawn from the members of the city with the best average.', many: true },
    { kind: 'golden', title: 'Golden P', icon: Crown, blurb: 'For whoever finds it (the Golden P isn’t live on the server yet).', many: true },
];
const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? `${n}th` : `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`);
/** A prize row in words: "2nd place", "Unbreakable". */
const prizeLabel = (r) => (r.kind === 'place' ? `${ordinal(r.place)} place` : PRIZE_KINDS.find(k => k.kind === r.kind)?.title ?? r.kind);

/** A failed prize save in words: which rule the row broke, not the constraint's name. */
function prizeError(e, v) {
    const what = v.kind === 'place' ? `a ${ordinal(v.place)} place prize` : `a ${PRIZE_KINDS.find(k => k.kind === v.kind)?.title ?? v.kind} prize`;
    if (e?.code === '23505') return `This round already has ${what}. Edit that one instead (reload if you can’t see it).`;
    if (e?.code === '42501') return 'Not allowed: only admins can change prizes. Sign in again and retry.';
    if (/one_winner|winners = 1/i.test(e?.message ?? '')) return 'A place or named prize goes to one person: only Every Move Counts, Top city and the Golden P can have more winners.';
    return `Couldn’t save: ${e?.message ?? 'something went wrong'}`;
}

function PrizesTab({ round }) {
    const toast = useToast();
    const { user } = useAuth();
    const [rows, setRows] = useState(null);
    const [draft, setDraft] = useState({}); // id or 'new-<kind>[-place]' -> row
    const [savingAll, setSavingAll] = useState(false);

    const load = useCallback(async () => {
        const { data, error } = await supabase.from('series_prizes').select('*').eq('round_id', round.id).order('kind').order('place');
        if (error) toast.error(error.message);
        setRows(data ?? []);
        setDraft({});
    }, [round.id, toast]);
    useEffect(() => { load(); }, [load]);

    const places = (rows ?? []).filter(r => r.kind === 'place').sort((a, b) => a.place - b.place);
    const val = (r) => draft[r.id] ?? r;
    const change = (r, patch) => setDraft(d => ({ ...d, [r.id]: { ...val(r), ...patch } }));
    // Unsaved: an edited row, or a row added here and never saved. Saving one
    // row must never throw the others away, so a save swaps in just that row.
    const unsaved = (rows ?? []).filter(r => r.id.startsWith('new') || draft[r.id]);
    const unsavedNames = unsaved.map(prizeLabel).join(', ');
    const dropDraft = (id) => setDraft(d => { const { [id]: _gone, ...rest } = d; return rest; });
    const box = useRef(null);

    useEffect(() => {
        if (!unsaved.length) return undefined;
        const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved.length]);

    // Another tab, round or season, or another admin page, unmounts this tab
    // and throws unsaved rows away without a page unload: ask before any click
    // that leaves. Capture phase, so a cancel stops the click before React
    // (and a router Link) ever sees it.
    useEffect(() => {
        if (!unsavedNames) return undefined;
        const guard = (e) => {
            const el = e.target instanceof Element ? e.target.closest('a[href], [data-leaves-prizes]') : null;
            if (!el || box.current?.contains(el) || el.getAttribute('target') === '_blank') return;
            if (window.confirm(`Not saved yet: ${unsavedNames}. Leave without saving? Nothing reaches the app until it’s saved.`)) return;
            e.preventDefault();
            e.stopPropagation();
        };
        document.addEventListener('click', guard, true);
        return () => document.removeEventListener('click', guard, true);
    }, [unsavedNames]);

    const save = async (r, { quiet = false } = {}) => {
        const v = val(r);
        if (!v.name?.trim()) { toast.error(v.kind === 'place' ? `The ${ordinal(v.place)} place prize needs a name` : 'A prize needs a name'); return false; }
        const row = { round_id: round.id, kind: v.kind, place: v.kind === 'place' ? v.place : null, name: v.name.trim(),
            sponsor: v.sponsor?.trim() || null, detail: v.detail?.trim() || null, image_url: v.image_url ?? null,
            winners: v.kind === 'place' ? 1 : Math.max(1, Number(v.winners) || 1), updated_at: new Date().toISOString(),
            // Only sent once the row knows the column (20261130170000), so a save never fails before it's applied.
            ...('ships' in v ? { ships: v.ships !== false } : {}) };
        const res = r.id.startsWith('new')
            ? await supabase.from('series_prizes').insert(row).select().single()
            : await supabase.from('series_prizes').update(row).eq('id', r.id).select().single();
        if (res.error) { toast.error(prizeError(res.error, v)); return false; }
        await logAction(user.id, r.id.startsWith('new') ? 'series_prize_create' : 'series_prize_update', 'series_prize', res.data.id, { round: round.slug, ...row });
        setRows(rs => rs.map(x => (x.id === r.id ? res.data : x)));
        dropDraft(r.id);
        if (!quiet) toast.success(`${v.name.trim()} saved`);
        return true;
    };
    const saveAll = async () => {
        setSavingAll(true);
        let ok = 0;
        for (const r of unsaved) {
            if (await save(r, { quiet: true })) ok += 1;
            else break;
        }
        setSavingAll(false);
        if (ok) toast.success(`${ok} prize${ok === 1 ? '' : 's'} saved`);
    };
    const remove = async (r) => {
        if (r.id.startsWith('new')) { setRows(rs => rs.filter(x => x.id !== r.id)); dropDraft(r.id); return; }
        const { error } = await supabase.from('series_prizes').delete().eq('id', r.id);
        if (error) { toast.error(`Couldn’t remove it: ${error.message}`); return; }
        await logAction(user.id, 'series_prize_delete', 'series_prize', r.id, { round: round.slug, name: r.name });
        setRows(rs => rs.filter(x => x.id !== r.id));
        dropDraft(r.id);
        toast.success('Prize removed');
    };
    const addPlace = () => {
        const next = (places.at(-1)?.place ?? 0) + 1;
        setRows(rs => [...rs, { id: `new-place-${next}`, kind: 'place', place: next, name: '', sponsor: '', detail: '', image_url: null, winners: 1 }]);
    };
    const addKind = (kind) => setRows(rs => [...rs, { id: `new-${kind}`, kind, place: null, name: '', sponsor: '', detail: '', image_url: null, winners: kind === 'city' ? 5 : kind === 'draw' ? 3 : kind === 'golden' ? 10 : 1 }]);

    if (!rows) return <Loading />;
    return (
        <div ref={box}>
            {unsaved.length > 0 && (
                <div className="sticky top-4 z-10 mb-8 flex items-center justify-between gap-4 px-5 py-3.5 rounded-2xl border border-[#F97316]/30 bg-[#FFF7ED] shadow-sm">
                    <span className="flex items-center gap-2.5 text-[13px] text-[#9A3412]">
                        <AlertTriangle size={15} className="shrink-0" />
                        {unsaved.length} prize{unsaved.length === 1 ? '' : 's'} not saved yet: {unsavedNames}. Nothing reaches the app until it’s saved.
                    </span>
                    <button className={btnGold} onClick={saveAll} disabled={savingAll}>
                        {savingAll ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save all
                    </button>
                </div>
            )}
            <Section title="Places" blurb="Finishing places, won by points: 1st Champion (gold), 2nd Contender (silver), 3rd Challenger (bronze), one winner each. Settling names as many places as the highest one entered here (a top 3 if none): with only a 1st entered, only 1st is named, so add 2nd and 3rd. The app shows these on the race and in “Ways to win”."
                right={<button className={btnQuiet} onClick={addPlace}><Plus size={13} /> Add a place</button>}>
                {places.length === 0 ? <Empty icon={Trophy} text="No place prizes yet" /> : (
                    <div className="space-y-3">{places.map(r => <PrizeRow key={r.id} r={val(r)} dirty={!!draft[r.id] || r.id.startsWith('new')} onChange={p => change(r, p)} onSave={() => save(r)} onRemove={() => remove(r)} />)}</div>
                )}
            </Section>
            {PRIZE_KINDS.map(k => {
                const r = rows.find(x => x.kind === k.kind);
                return (
                    <Section key={k.kind} title={k.title} blurb={k.blurb}
                        right={!r && <button className={btnQuiet} onClick={() => addKind(k.kind)}><Plus size={13} /> Add</button>}>
                        {r ? <PrizeRow r={val(r)} many={k.many} dirty={!!draft[r.id] || r.id.startsWith('new')} onChange={p => change(r, p)} onSave={() => save(r)} onRemove={() => remove(r)} />
                            : <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>Not set. {k.kind === 'draw' ? 'Settling draws 3 winners without one.' : 'Nothing is awarded.'}</div>}
                    </Section>
                );
            })}
        </div>
    );
}

function PrizeRow({ r, many, dirty, onChange, onSave, onRemove }) {
    return (
        <div className={`${card} flex items-start gap-5 p-4`}>
            <PrizeImage value={r.image_url} onChange={url => onChange({ image_url: url })} />
            <div className="flex-1 min-w-0 grid grid-cols-2 gap-3">
                <div className="col-span-2 flex items-center gap-3">
                    {r.kind === 'place' && <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#B8A800] w-10 shrink-0">{ordinal(r.place)}</span>}
                    <input className={`${input} flex-1`} maxLength={120} value={r.name ?? ''} placeholder="Prize · e.g. Wellness day for two" onChange={e => onChange({ name: e.target.value })} />
                </div>
                <input className={input} maxLength={120} value={r.sponsor ?? ''} placeholder="From · e.g. Mandarin Oriental" onChange={e => onChange({ sponsor: e.target.value })} />
                {many ? (
                    <div className="flex items-center gap-2">
                        <input type="number" min={1} max={100} className={`${input} w-24`} value={r.winners ?? 1} onChange={e => onChange({ winners: e.target.value })} />
                        <span className="text-[11px] text-[#999999]">winners</span>
                    </div>
                ) : <div />}
                <input className={`${input} col-span-2`} maxLength={240} value={r.detail ?? ''} placeholder="One line · e.g. A 2-hour ritual with spa access" onChange={e => onChange({ detail: e.target.value })} />
                <ShipsToggle value={r.ships !== false} onChange={ships => onChange({ ships })} className="col-span-2" />
            </div>
            <div className="flex flex-col gap-2">
                <button className={btnGold} onClick={onSave} disabled={!dirty}><Save size={13} /> Save</button>
                <button className={btnDanger} onClick={onRemove}><Trash2 size={13} /></button>
            </div>
        </div>
    );
}

/** "Goes in the post": the winner is asked for an address (20261130170000). Off for a code, a voucher, or a prize collected in person. */
function ShipsToggle({ value, onChange, className = '' }) {
    return (
        <label className={`flex items-center gap-2.5 text-[12px] text-[#555555] cursor-pointer select-none ${className}`}>
            <input type="checkbox" className="accent-[#B8A800] w-4 h-4" checked={value} onChange={e => onChange(e.target.checked)} />
            <Truck size={13} className="text-[#999999]" />
            {value ? 'Goes in the post: the winner is asked for their address' : 'Not posted (a code, a voucher, collected in person): nobody is asked for an address'}
        </label>
    );
}

function PrizeImage({ value, onChange }) {
    const toast = useToast();
    const [uploading, setUploading] = useState(false);
    const handle = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!file.type?.startsWith('image/')) { toast.error('That isn’t an image'); return; }
        if (file.size > 5 * 1024 * 1024) { toast.error('Keep the image under 5MB'); return; }
        setUploading(true);
        try { onChange(await uploadPublicImage('reward-images', file, 'series-prizes')); toast.success('Image uploaded: save to apply'); }
        catch (err) { toast.error(err.message ?? 'Upload failed'); }
        finally { setUploading(false); }
    };
    return (
        <label className={`relative w-[104px] h-[104px] shrink-0 rounded-2xl overflow-hidden cursor-pointer flex items-center justify-center ${value ? 'bg-[#141414]' : 'border border-dashed border-[#D8D8D2] bg-[#FAFAF8] text-[#999999] hover:text-[#1A1A1A]'} ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            {value ? <img src={storageImage(value, 256)} alt="" className="w-full h-full object-cover" />
                : (uploading ? <LoaderCircle size={16} className="animate-spin" /> : <span className="flex flex-col items-center gap-1.5 text-[9px] font-black uppercase tracking-[0.18em]"><ImagePlus size={16} />Image</span>)}
            <input type="file" accept="image/*" className="hidden" onChange={handle} disabled={uploading} />
        </label>
    );
}

// ── Moments ──────────────────────────────────────────────────────────────────

// What each moment does on the server (20261023090000_series_moments.sql).
// ── Bounties ─────────────────────────────────────────────────────────────────
// 20261118160000_series_bounties.sql. Put a bounty on a member with a prize:
// the first member who was below them then and climbs above them wins it.
// Members already ahead can't claim it. Checked every minute (held in Blind
// Mode). Never points, and apart from the one-prize-each results.

const BOUNTY_ENDED = { admin: 'Ended here', expired: 'End time passed', round_over: 'Round finished', target_out: 'They left the board' };
const BLANK_BOUNTY = { prize: '', detail: '', sponsor: '', image_url: null, ends: '', ships: true };
const sentence = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

function BountiesTab({ round, preset, onPresetUsed }) {
    const toast = useToast();
    const { user } = useAuth();
    const [list, setList] = useState(null);
    const [loadError, setLoadError] = useState(null);
    const [members, setMembers] = useState(null); // admin_series_board, members only
    const [filter, setFilter] = useState('');
    const filterRef = useRef('');
    const [target, setTarget] = useState(null);
    const [form, setForm] = useState(BLANK_BOUNTY);
    const [confirming, setConfirming] = useState(false);
    const [ending, setEnding] = useState(null);
    const formRef = useRef(null);
    const st = roundState(round);
    const running = st.key === 'running';

    const load = useCallback(async () => {
        const { data, error } = await supabase.rpc('admin_series_bounties', { p_slug: round.slug });
        if (error) { setLoadError(error); setList(l => l ?? []); return; }
        setLoadError(null);
        setList(data ?? []);
    }, [round.slug]);
    // Everyone in the round, best first (up to 200; the filter goes to the server).
    const loadMembers = useCallback(async (term) => {
        const { data, error } = await supabase.rpc('admin_series_board', { p_slug: round.slug, p_offset: 0, p_limit: 200, p_real_only: true, p_search: term || null });
        if (error) { toast.error(rpcError(error)); setMembers(m => m ?? { rows: [], matches: 0 }); return; }
        // Members only (the server already leaves pacers out): a pacer can never carry a bounty.
        setMembers({ rows: (data?.rows ?? []).filter(r => !r.pacer), matches: data?.matches ?? 0 });
    }, [round.slug, toast]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        filterRef.current = filter.trim();
        const t = setTimeout(() => loadMembers(filter.trim()), filter ? 250 : 0);
        return () => clearTimeout(t);
    }, [filter, loadMembers]);
    // Claims land on the minute and points move: keep both current while it's open.
    useEffect(() => {
        const t = setInterval(() => { load(); loadMembers(filterRef.current); }, 30_000);
        return () => clearInterval(t);
    }, [load, loadMembers]);
    const pick = (m) => {
        setTarget(m);
        setForm(BLANK_BOUNTY);
        setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    };
    // "Bounty" on the Board tab opens here with that member picked.
    useEffect(() => {
        if (!preset) return;
        pick(preset);
        onPresetUsed?.();
    }, [preset, onPresetUsed]);

    const live = (list ?? []).filter(b => b.status === 'live');
    const done = (list ?? []).filter(b => b.status !== 'live');
    const hunted = new Set(live.map(b => b.target.user_id));
    const onTarget = target && live.find(b => b.target.user_id === target.user_id);
    const set = (patch) => setForm(f => ({ ...f, ...patch }));
    // Before 20261118160000 is applied the bounty functions don't exist yet.
    const notApplied = loadError && /admin_series_bounties|could not find the function|PGRST202/i.test(`${loadError.code ?? ''} ${loadError.message ?? ''}`);

    const place = async () => {
        const args = {
            p_slug: round.slug, p_user: target.user_id, p_prize: form.prize.trim(),
            p_detail: form.detail.trim() || null, p_sponsor: form.sponsor.trim() || null,
            p_image_url: form.image_url ?? null, p_ends_at: form.ends ? londonValue(form.ends) : null,
        };
        const { data, error } = await supabase.rpc('admin_series_place_bounty', args);
        if (error) { toast.error(sentence(rpcError(error))); return; }
        // Not posted: nobody is asked for an address when it's claimed (20261130170000).
        if (!form.ships) {
            const off = await supabase.rpc('admin_series_bounty_ships', { p_id: data.id, p_ships: false });
            if (off.error) toast.error(`Bounty placed, but it’s still set to go in the post: ${sentence(rpcError(off.error))}`);
        }
        await logAction(user.id, 'series_bounty_place', 'user', target.user_id, {
            round: round.slug, bounty: data.id, name: target.name, prize: args.p_prize, sponsor: args.p_sponsor,
            detail: args.p_detail, ends_at: args.p_ends_at, ahead: data.ahead, chasers: data.chasers, ships: form.ships,
        });
        toast.success(`Bounty on ${target.name}: ${data.chasers} member${data.chasers === 1 ? '' : 's'} can claim it`);
        setConfirming(false);
        setTarget(null);
        setForm(BLANK_BOUNTY);
        load();
    };
    const end = async () => {
        const { error } = await supabase.rpc('admin_series_end_bounty', { p_id: ending.id });
        if (error) { toast.error(sentence(rpcError(error))); return; }
        await logAction(user.id, 'series_bounty_end', 'user', ending.target.user_id, { round: round.slug, bounty: ending.id, name: ending.target.name, prize: ending.prize });
        toast.success(`Bounty on ${ending.target.name} ended`);
        setEnding(null);
        load();
    };

    if (!list) return <Loading />;
    return (
        <>
            {loadError && (
                <div className="mb-8 flex items-start gap-2.5 px-5 py-4 rounded-2xl border border-[#F43F5E]/30 bg-[#FFF1F2] text-[13px] text-[#BE123C]">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    <span>{notApplied
                        ? <>Bounties aren’t switched on in this database yet: the <b>series_bounties</b> migration (20261118160000) hasn’t been applied. You can see the members below, but placing a bounty will fail until it is.</>
                        : <>Couldn’t load the bounties: {loadError.message}</>}</span>
                </div>
            )}

            <Section title="Live" blurb="On now. ‘Can claim’ = members on the board who weren’t ahead of them when it went on."
                right={<button className={btnQuiet} onClick={load}><RefreshCw size={13} /> Refresh</button>}>
                {live.length === 0 ? <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>{notApplied ? 'Nothing yet: bounties aren’t switched on.' : 'No bounty on anyone right now. Pick a member below.'}</div> : (
                    <div className={`${card} divide-y divide-[#F0F0EC]`}>
                        {live.map(b => <BountyLine key={b.id} b={b} right={<button className={btnDanger} onClick={() => setEnding(b)}><X size={13} /> End</button>} />)}
                    </div>
                )}
            </Section>

            <Section title="Put a bounty on someone"
                blurb="Everyone in the round, best first. The first member who’s below them now and climbs above them on Series points wins the prize; anyone already ahead can’t claim it, so someone near the top makes the best race. Checked every minute, held in Blind Mode. Never points, separate from the round’s other prizes, no pushes: the app shows a BOUNTY tag on their row and a card on the Overall tab.">
                {!running ? (
                    <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>
                        {st.key === 'upcoming' ? `${round.name} hasn’t started: a bounty can go on once it’s running.` : `${round.name} has finished.`}
                    </div>
                ) : (
                    <>
                        {target && (
                            <div ref={formRef} className={`${card} p-5 mb-4 border-[#E58A3A]/40`}>
                                <div className="flex items-center gap-4 mb-5 pb-5 border-b border-[#F0F0EC]">
                                    <div className="w-10 h-10 rounded-full bg-[#E58A3A]/10 text-[#C2410C] flex items-center justify-center shrink-0"><Crosshair size={17} /></div>
                                    <div className="flex-1 min-w-0">
                                        <div className="text-[15px] font-semibold text-[#1A1A1A]">
                                            Bounty on <Link to={`/admin/users/${target.user_id}`} className="hover:underline">{target.name}</Link>
                                            {target.member_id && <span className="ml-2 text-[11px] font-mono text-[#AAAAAA]">{target.member_id}</span>}
                                        </div>
                                        <div className="text-[12px] text-[#888888]">{target.place ? `${ordinal(target.place)} on the board · ` : ''}{fmtN(target.points)} pts now</div>
                                    </div>
                                    <button className={btnQuiet} onClick={() => setTarget(null)}><X size={13} /> Cancel</button>
                                </div>
                                {onTarget ? (
                                    <p className="text-[12.5px] text-[#9A3412]">{target.name} already has a live bounty ({onTarget.prize}). End it above to put a new one on them.</p>
                                ) : (
                                    <div className="flex items-start gap-5">
                                        <PrizeImage value={form.image_url} onChange={url => set({ image_url: url })} />
                                        <div className="flex-1 min-w-0 grid grid-cols-2 gap-3">
                                            <input autoFocus className={`${input} col-span-2`} maxLength={80} value={form.prize} placeholder="Prize · e.g. £50 Gymshark voucher" onChange={e => set({ prize: e.target.value })} />
                                            <input className={input} maxLength={60} value={form.sponsor} placeholder="From · e.g. Gymshark (optional)" onChange={e => set({ sponsor: e.target.value })} />
                                            <div className="flex items-center gap-2">
                                                <input type="datetime-local" className={`${input} flex-1`} value={form.ends}
                                                    min={londonInput(new Date().toISOString())} max={londonInput(round.ends_at)} onChange={e => set({ ends: e.target.value })} />
                                                {form.ends && <button className="text-[#AAAAAA] hover:text-[#1A1A1A]" onClick={() => set({ ends: '' })} title="No end time"><X size={14} /></button>}
                                            </div>
                                            <input className={`${input} col-span-2`} maxLength={200} value={form.detail} placeholder="Note for the team (not shown in the app) · e.g. Gymshark send the code" onChange={e => set({ detail: e.target.value })} />
                                            <ShipsToggle value={form.ships} onChange={ships => set({ ships })} className="col-span-2" />
                                            <p className="col-span-2 text-[11px] text-[#999999]">Ends (London) is optional: with none it runs until someone claims it, you end it or the round finishes.</p>
                                        </div>
                                        <button className={btnGold} disabled={!form.prize.trim()} onClick={() => setConfirming(true)}><Crosshair size={13} /> Place</button>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className={`${card} overflow-hidden`}>
                            <div className="flex items-center gap-4 px-6 py-4 border-b border-[#F0F0EC]">
                                <div className="relative flex-1 max-w-md">
                                    <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#AAAAAA]" />
                                    <input className={`${input} w-full pl-11 h-11 bg-white`} value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter by name, username or POWR ID" />
                                </div>
                                {members && <span className="ml-auto text-[10px] uppercase tracking-[0.3em] text-[#999999] font-black">
                                    {fmtN(members.matches)} {filter.trim() ? 'matching' : `member${members.matches === 1 ? '' : 's'} in ${round.name}`}
                                </span>}
                            </div>
                            {!members ? <Loading /> : members.rows.length === 0 ? (
                                <div className="px-6 py-5 text-[12.5px] text-[#999999]">{filter.trim() ? `Nobody in ${round.name} matches “${filter.trim()}”.` : `Nobody has joined ${round.name} yet.`}</div>
                            ) : (
                                <table className="w-full text-[13px]">
                                    <thead>
                                        <tr className="text-[9.5px] font-black uppercase tracking-[0.22em] text-[#999999] border-b border-[#F0F0EC]">
                                            <th className="text-left px-6 py-3 w-24">Place</th>
                                            <th className="text-left px-2 py-3">Name</th>
                                            <th className="text-right px-2 py-3">Today</th>
                                            <th className="text-right px-2 py-3">Points</th>
                                            <th className="px-6 py-3 w-[190px]" />
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#F4F4F1]">
                                        {members.rows.map(r => {
                                            const has = hunted.has(r.user_id);
                                            const picked = target?.user_id === r.user_id;
                                            return (
                                                <tr key={r.user_id} className={picked ? 'bg-[#FFF7ED]' : 'hover:bg-[#FAFAF8]'}>
                                                    <td className="px-6 py-3 tabular-nums font-mono">{r.rank <= 3 ? <span className="font-bold text-[#B8A800]">{r.rank}</span> : r.rank}</td>
                                                    <td className="px-2 py-3">
                                                        <span className="mr-2">{flag(r.country)}</span>
                                                        <Link to={`/admin/users/${r.user_id}`} className="font-medium text-[#1A1A1A] hover:underline">{r.name}</Link>
                                                        {r.member_id && <span className="ml-2 text-[10.5px] font-mono text-[#AAAAAA]">{r.member_id}</span>}
                                                        {has && <span className="ml-2"><Pill color="#E58A3A"><Crosshair size={10} /> Bounty</Pill></span>}
                                                    </td>
                                                    <td className="px-2 py-3 text-right tabular-nums">{r.today ? `+${r.today}` : ''}</td>
                                                    <td className="px-2 py-3 text-right tabular-nums font-semibold">{fmtN(r.points)}</td>
                                                    <td className="px-6 py-2 text-right">
                                                        {has ? <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#AAAAAA]">Has one</span>
                                                            : picked ? <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#C2410C]">Picked</span>
                                                                : <button className={btnQuiet} onClick={() => pick({ user_id: r.user_id, name: r.name, member_id: r.member_id, points: r.points, place: r.rank })}><Crosshair size={13} /> Put a bounty</button>}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                            {members && members.matches > members.rows.length && (
                                <div className="px-6 py-3 border-t border-[#F0F0EC] text-[11px] text-[#999999]">Showing the top {fmtN(members.rows.length)} of {fmtN(members.matches)}: filter to find anyone else.</div>
                            )}
                        </div>
                    </>
                )}
            </Section>

            <Section title="Claimed and ended" blurb="They aren’t part of Results. A claimed bounty that goes in the post shows on Delivery, where the winner’s address comes in.">
                {done.length === 0 ? <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>None yet.</div> : (
                    <div className={`${card} divide-y divide-[#F0F0EC]`}>
                        {done.map(b => <BountyLine key={b.id} b={b} />)}
                    </div>
                )}
            </Section>

            <Confirm open={confirming} title={`Put a bounty on ${target?.name}?`}
                body={`Prize: ${form.prize.trim()}${form.sponsor.trim() ? ` (from ${form.sponsor.trim()})` : ''}. ${form.ends ? `Ends ${form.ends.replace('T', ' at ')} (London) unless it’s claimed first.` : 'Runs until it’s claimed, you end it or the round finishes.'} It shows in the app straight away.`}
                confirmLabel="Place bounty" onCancel={() => setConfirming(false)} onConfirm={place} />
            <Confirm open={!!ending} danger title={`End the bounty on ${ending?.target.name}?`}
                body={`${ending?.prize}. Nobody wins it, and it leaves the app within a minute.`}
                confirmLabel="End bounty" onCancel={() => setEnding(null)} onConfirm={end} />
        </>
    );
}

function BountyLine({ b, right }) {
    const claimed = b.status === 'claimed';
    return (
        <div className="flex items-center gap-5 px-6 py-4">
            <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-[#E58A3A]/10 flex items-center justify-center text-[#C2410C]">
                {b.image_url ? <img src={storageImage(b.image_url, 128)} alt="" className="w-full h-full object-cover" /> : <Crosshair size={18} />}
            </div>
            <div className="flex-1 min-w-0">
                <div className="text-[13.5px] text-[#1A1A1A]">
                    <span className="font-semibold">{b.prize}</span>{b.sponsor && <span className="text-[#888888]"> · {b.sponsor}</span>}
                    <span className="text-[#888888]"> on </span>
                    <Link to={`/admin/users/${b.target.user_id}`} className="font-semibold hover:underline">{b.target.name}</Link>
                    {b.target.member_id && <span className="ml-1.5 text-[10.5px] font-mono text-[#AAAAAA]">{b.target.member_id}</span>}
                </div>
                <div className="text-[12px] text-[#888888] mt-0.5">
                    {b.status === 'live' && <>
                        {b.target.place ? `#${b.target.place} · ` : ''}{fmtN(b.target.points)} pts now · {fmtN(b.chasers)} can claim · {fmtN(b.ahead)} {b.ahead === 1 ? 'was' : 'were'} ahead · placed {fmtWhen(b.created_at)} · {b.ends_at ? `ends ${fmtWhen(b.ends_at)}` : 'no end time'}
                    </>}
                    {claimed && <>
                        Claimed {fmtWhen(b.claimed_at)} by{' '}
                        {b.claimer ? <Link to={`/admin/users/${b.claimer.user_id}`} className="font-semibold text-[#1A1A1A] hover:underline">{b.claimer.name}</Link> : 'a deleted account'}
                        {b.claimer?.member_id && <span className="ml-1 font-mono text-[10.5px] text-[#AAAAAA]">{b.claimer.member_id}</span>}
                        {' '}({fmtN(b.claimer_points)} pts vs {fmtN(b.target_points)}) · placed {fmtWhen(b.created_at)}
                    </>}
                    {b.status === 'ended' && <>{BOUNTY_ENDED[b.end_reason] ?? 'Ended'} {fmtWhen(b.ended_at)} · nobody won it · placed {fmtWhen(b.created_at)}</>}
                </div>
            </div>
            {b.status === 'live' && <Pill color="#E58A3A"><Crosshair size={10} /> Live</Pill>}
            {claimed && <Pill color="#10B981"><Check size={10} /> Claimed</Pill>}
            {b.status === 'ended' && <Pill color="#9CA3AF">Ended</Pill>}
            {right}
        </div>
    );
}

const MOMENT_KINDS = {
    gun:         { label: 'The Gun', icon: Flag, blurb: 'The round opens. An announcement, nothing else.', boost: false,
                   name: 'The Gun', line: 'The board is live. Every verified session counts from now.' },
    double_down: { label: 'Double Down', icon: Zap, blurb: 'The activities you pick count more for the window.', boost: true,
                   name: 'Double Down', line: 'Runs count 2× today, until midnight.', multiplier: 2, activities: ['running'] },
    event_night: { label: 'Event night', icon: MapPin, blurb: 'Sessions verified at one venue count more.', boost: true,
                   name: 'Event night', line: 'Check in at the event for 2× Series points.', multiplier: 2 },
    power_hour:  { label: 'Power Hour', icon: Timer, blurb: 'Every session counts more for the window.', boost: true,
                   name: 'Power Hour', line: 'Every session counts 2× for the next hour.', multiplier: 2 },
    all_in:      { label: 'All In', icon: Flame, blurb: 'Everyone outside the top N (when it starts) gets the boost.', boost: true,
                   name: 'All In', line: 'The last 48 hours: ×1.5 for everyone outside the top 10.', multiplier: 1.5, top_n: 10 },
    blind:       { label: 'Blind Mode', icon: EyeOff, blurb: 'Every rank hidden while it’s on, and no “passed you” pushes.', boost: false,
                   name: 'Blind Mode', line: 'Every rank is hidden. Keep moving.' },
    plague:      { label: 'The Plague', icon: Users, blurb: 'No boost. Friends who join with a member’s code in this window count for Squad Builder.', boost: false,
                   name: 'The Plague', line: 'For two days, every friend who joins with your code counts for Squad Builder.' },
};
const MOMENT_ACTIVITIES = ['running', 'cycling', 'gym', 'swimming', 'walking', 'hiit', 'yoga', 'sports', 'dance'];

/** 'YYYY-MM-DDTHH:MM' in London, for a datetime-local input. */
const londonInput = (iso) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: LONDON, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
    const g = (t) => parts.find(p => p.type === t)?.value;
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
};
/** A datetime-local value, read as London time, the way Postgres takes it. */
const londonValue = (v) => `${v.replace('T', ' ')} Europe/London`;
/** Day n of the round (1 = first day) at hh:mm, as an input value. */
const roundAt = (round, n, hhmm = '00:00') => {
    const days = roundState(round).days;
    const d = Math.max(1, Math.min(days + 1, n));
    return `${addDays(londonDay(round.starts_at), d - 1)}T${hhmm}`;
};
/** The usual timing for each kind, scaled to the round's length. */
function defaultWindow(round, kind) {
    const days = roundState(round).days;
    const at = (n) => Math.max(1, Math.min(days, Math.round((n / 15) * days)));
    switch (kind) {
        case 'gun': return [roundAt(round, 1), roundAt(round, 2)];
        case 'double_down': return [roundAt(round, at(4)), roundAt(round, at(4) + 1)];
        case 'event_night': return [roundAt(round, at(6), '18:00'), roundAt(round, at(6) + 1)];
        case 'blind': return [roundAt(round, at(10)), roundAt(round, at(10) + 2)];
        case 'plague': return [roundAt(round, at(8)), roundAt(round, at(8) + 2)];
        case 'power_hour': return [roundAt(round, at(12), '18:00'), roundAt(round, at(12), '19:00')];
        default: return [roundAt(round, Math.max(1, days - 1)), roundAt(round, days + 1)];
    }
}
const effectOf = (m) => {
    const x = `×${Number(m.multiplier).toString()}`;
    switch (m.kind) {
        case 'double_down': return `${x} on ${(m.activities ?? []).join(', ') || 'every activity'}`;
        case 'event_night': return `${x} at ${m.partners?.name ?? 'the venue'}`;
        case 'power_hour': return `${x} on every session`;
        case 'all_in': return `${x} for everyone outside the top ${m.top_n}`;
        case 'blind': return 'Ranks hidden · no “passed you” pushes';
        case 'plague': return 'No boost · friends who join count for Squad Builder';
        default: return 'Announcement';
    }
};

function MomentsTab({ round }) {
    const toast = useToast();
    const { user } = useAuth();
    const [rows, setRows] = useState(null);
    const [pushOn, setPushOn] = useState(null);
    const [edit, setEdit] = useState(null);
    const [busy, setBusy] = useState(false);
    const [del, setDel] = useState(null);
    const [venueQ, setVenueQ] = useState('');
    const [venues, setVenues] = useState([]);

    const load = useCallback(async () => {
        const [m, n] = await Promise.all([
            supabase.from('series_moments').select('*, partners(name)').eq('round_id', round.id).order('starts_at'),
            supabase.from('notification_config').select('enabled').eq('type', 'series_moment').maybeSingle(),
        ]);
        if (m.error) toast.error(m.error.message);
        setRows(m.data ?? []);
        setPushOn(n.data?.enabled ?? null);
    }, [round.id, toast]);
    useEffect(() => { load(); }, [load]);

    const open = (m, kind = 'power_hour') => {
        if (m) {
            setEdit({ ...m, start: londonInput(m.starts_at), end: londonInput(m.ends_at), venueName: m.partners?.name ?? '' });
        } else {
            const k = MOMENT_KINDS[kind];
            const [start, end] = defaultWindow(round, kind);
            setEdit({ kind, name: k.name, line: k.line, start, end, multiplier: k.multiplier ?? 1, activities: k.activities ?? null,
                partner_id: null, venueName: '', top_n: k.top_n ?? null, secret: false, push: true });
        }
        setVenueQ(''); setVenues([]);
    };
    const set = (patch) => setEdit(e => ({ ...e, ...patch }));
    const pickKind = (kind) => {
        const k = MOMENT_KINDS[kind];
        const [start, end] = defaultWindow(round, kind);
        set({ kind, name: k.name, line: k.line, multiplier: k.multiplier ?? 1, activities: k.activities ?? null, top_n: k.top_n ?? null,
            ...(edit?.id ? {} : { start, end }) });
    };
    useEffect(() => {
        if (!edit || edit.kind !== 'event_night' || venueQ.trim().length < 2) { setVenues([]); return undefined; }
        const t = setTimeout(async () => {
            const { data } = await supabase.from('partners').select('id, name, city').ilike('name', `%${venueQ.trim().replace(/[%,()]/g, ' ')}%`).order('name').limit(8);
            setVenues(data ?? []);
        }, 250);
        return () => clearTimeout(t);
    }, [venueQ, edit]);

    const backwards = !!(edit?.start && edit?.end && edit.end <= edit.start);
    const save = async () => {
        const e = edit;
        if (!e.name?.trim()) { toast.error('Give it a name'); return; }
        if (backwards) { toast.error('It has to end after it starts'); return; }
        const k = MOMENT_KINDS[e.kind];
        const row = {
            round_id: round.id, kind: e.kind, name: e.name.trim(), line: e.line?.trim() || null,
            starts_at: londonValue(e.start), ends_at: londonValue(e.end),
            multiplier: k.boost ? Number(e.multiplier) : 1,
            activities: e.kind === 'double_down' && e.activities?.length ? e.activities : null,
            partner_id: e.kind === 'event_night' ? e.partner_id : null,
            top_n: e.kind === 'all_in' ? Number(e.top_n) : null,
            secret: !!e.secret, push: !!e.push,
        };
        setBusy(true);
        const res = e.id
            ? await supabase.from('series_moments').update(row).eq('id', e.id).select().single()
            : await supabase.from('series_moments').insert(row).select().single();
        setBusy(false);
        if (res.error) { toast.error(rpcError(res.error)); return; }
        await logAction(user.id, e.id ? 'series_moment_update' : 'series_moment_create', 'series_moment', res.data.id, { round: round.slug, ...row });
        toast.success(e.id ? 'Moment saved' : 'Moment added');
        setEdit(null);
        load();
    };
    const remove = async () => {
        const { error } = await supabase.from('series_moments').delete().eq('id', del.id);
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, 'series_moment_delete', 'series_moment', del.id, { round: round.slug, name: del.name });
        toast.success('Moment removed');
        setDel(null);
        load();
    };
    const usualSet = async () => {
        const kinds = ['gun', 'double_down', 'plague', 'blind', 'power_hour', 'all_in'];
        const inserts = kinds.map((kind) => {
            const k = MOMENT_KINDS[kind];
            const [start, end] = defaultWindow(round, kind);
            return { round_id: round.id, kind, name: k.name, line: k.line, starts_at: londonValue(start), ends_at: londonValue(end),
                multiplier: k.multiplier ?? 1, activities: k.activities ?? null, top_n: k.top_n ?? null, secret: false, push: true };
        });
        const { error } = await supabase.from('series_moments').insert(inserts);
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, 'series_moment_usual_set', 'series_round', round.id, { round: round.slug, kinds });
        toast.success('Added The Gun, Double Down, Blind Mode, Power Hour and All In: check the dates');
        load();
    };

    if (!rows) return <Loading />;
    const now = Date.now();
    return (
        <>
            <Section title="Moments" blurb="Windows inside the round that change the game. Boosts multiply Series points only (never POWR points), never stack, and top out at ×2. Members see the next moment named, the later ones sealed, and a secret one only when it starts."
                right={<div className="flex items-center gap-2">
                    {rows.length === 0 && <button className={btnQuiet} onClick={usualSet}><Zap size={13} /> Add the usual set</button>}
                    <button className={btnGold} onClick={() => open(null)}><Plus size={13} /> Add a moment</button>
                </div>}>
                <div className={`${card} px-6 py-4 mb-4 flex items-center gap-3 text-[12.5px] text-[#666666]`}>
                    <Bell size={14} className="text-[#999999]" />
                    Moment pushes are {pushOn ? <b className="text-[#10B981]">on</b> : <b className="text-[#F97316]">off</b>} (each moment also has its own switch).
                    <Link to="/admin/notifications" className="inline-flex items-center gap-1.5 text-[#8a7600] font-semibold hover:underline ml-1">Switch in Notifications <ExternalLink size={12} /></Link>
                </div>
                {rows.length === 0 ? <Empty icon={Zap} text="No moments in this round yet" /> : (
                    <div className={`${card} divide-y divide-[#F4F4F1] overflow-hidden`}>
                        {rows.map(m => {
                            const K = MOMENT_KINDS[m.kind];
                            const st = now >= new Date(m.ends_at).getTime() ? { label: 'Done', color: '#6B7280' }
                                : now >= new Date(m.starts_at).getTime() ? { label: 'On now', color: '#10B981' } : { label: 'Upcoming', color: '#3B82F6' };
                            return (
                                <div key={m.id} className="flex items-center gap-5 px-6 py-4 hover:bg-[#FAFAF8]">
                                    <div className="w-11 h-11 rounded-2xl shrink-0 flex items-center justify-center bg-[#E8D200]/10 border border-[#E8D200]/30">
                                        {K ? <K.icon size={18} className="text-[#8a7600]" /> : null}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                                            <span className="text-[14.5px] font-semibold text-[#1A1A1A]">{m.name}</span>
                                            <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[#AAAAAA]">{K?.label}</span>
                                            <Pill color={st.color}>{st.label}</Pill>
                                            {m.secret && <Pill color="#8B5CF6"><Lock size={10} /> Secret</Pill>}
                                            {m.push ? <Pill color={m.pushed_at ? '#6B7280' : '#0EA5E9'}><Bell size={10} /> {m.pushed_at ? `Pushed ${fmtWhen(m.pushed_at)}` : 'Push'}</Pill> : null}
                                        </div>
                                        <p className="text-[12.5px] text-[#777777]">{fmtWhen(m.starts_at)} → {fmtWhen(m.ends_at)} · {effectOf(m)}</p>
                                        {m.line && <p className="text-[12px] text-[#999999] mt-0.5 truncate">“{m.line}”</p>}
                                    </div>
                                    <button className={btnQuiet} onClick={() => open(m)}>Edit</button>
                                    <button className={btnDanger} onClick={() => setDel(m)}><Trash2 size={13} /></button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </Section>

            {edit && (
                <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6" onClick={() => setEdit(null)}>
                    <div className={`${card} w-full max-w-2xl p-8 shadow-2xl max-h-[90vh] overflow-y-auto`} onClick={ev => ev.stopPropagation()}>
                        <div className="flex items-center justify-between mb-6">
                            <h3 className="text-2xl font-bold text-[#1A1A1A] tracking-tight">{edit.id ? 'Edit moment' : 'Add a moment'}</h3>
                            <button className="w-9 h-9 rounded-xl hover:bg-[#F4F4F1] flex items-center justify-center" onClick={() => setEdit(null)}><X size={16} /></button>
                        </div>
                        <div className="grid grid-cols-3 gap-2 mb-2">
                            {Object.entries(MOMENT_KINDS).map(([key, k]) => (
                                <button key={key} type="button" onClick={() => pickKind(key)}
                                    className={`flex items-center gap-2.5 h-12 px-3 rounded-xl border text-left transition-all ${edit.kind === key ? 'border-[#B8A800] bg-[#E8D200]/10' : 'border-[#E6E6E1] hover:border-[#D8D8D2]'}`}>
                                    <k.icon size={15} className="text-[#8a7600] shrink-0" />
                                    <span className="text-[12.5px] font-semibold text-[#1A1A1A]">{k.label}</span>
                                </button>
                            ))}
                        </div>
                        <p className="text-[12px] text-[#888888] mb-6">{MOMENT_KINDS[edit.kind]?.blurb}</p>
                        <div className="grid grid-cols-2 gap-5">
                            <Field label="Name" hint="On the card and as the push title"><input className={input} value={edit.name} onChange={e => set({ name: e.target.value })} /></Field>
                            <div />
                            <div className="col-span-2">
                                <Field label="Line" hint="One line on the card and in the push (English for now)">
                                    <input className={`${input} w-full`} maxLength={120} value={edit.line ?? ''} onChange={e => set({ line: e.target.value })} />
                                </Field>
                            </div>
                            <Field label="Starts (London)"><input type="datetime-local" className={input} value={edit.start} onChange={e => set({ start: e.target.value })} /></Field>
                            <Field label="Ends (London)">
                                <input type="datetime-local" className={`${input} ${backwards ? 'border-[#F43F5E]/60' : ''}`} value={edit.end} onChange={e => set({ end: e.target.value })} />
                            </Field>
                            {backwards && <p className="col-span-2 -mt-2 text-[12px] font-semibold text-[#E11D48]">It has to end after it starts.</p>}
                            {MOMENT_KINDS[edit.kind]?.boost && (
                                <Field label="Boost" hint="Series points only; the highest boost a session qualifies for, at most ×2">
                                    <select className={input} value={edit.multiplier} onChange={e => set({ multiplier: e.target.value })}>
                                        {[1.25, 1.5, 1.75, 2].map(x => <option key={x} value={x}>×{x}</option>)}
                                    </select>
                                </Field>
                            )}
                            {edit.kind === 'all_in' && (
                                <Field label="Who misses out" hint="The top N when it starts get no boost">
                                    <input type="number" min={1} className={input} value={edit.top_n ?? 10} onChange={e => set({ top_n: e.target.value })} />
                                </Field>
                            )}
                            {edit.kind === 'double_down' && (
                                <div className="col-span-2">
                                    <Field label="Activities that count" hint="None picked = every activity">
                                        <div className="flex flex-wrap gap-2">
                                            {MOMENT_ACTIVITIES.map(a => {
                                                const on = (edit.activities ?? []).includes(a);
                                                return (
                                                    <button key={a} type="button"
                                                        onClick={() => set({ activities: on ? edit.activities.filter(x => x !== a) : [...(edit.activities ?? []), a] })}
                                                        className={`h-9 px-3.5 rounded-full border text-[12px] font-semibold capitalize transition-all ${on ? 'bg-[#E8D200] border-[#E8D200] text-[#080808]' : 'border-[#E6E6E1] text-[#555555] hover:border-[#D8D8D2]'}`}>
                                                        {a}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </Field>
                                </div>
                            )}
                            {edit.kind === 'event_night' && (
                                <div className="col-span-2">
                                    <Field label="Venue" hint={edit.partner_id ? `Picked: ${edit.venueName}` : 'Sessions verified at this venue get the boost'}>
                                        <input className={`${input} w-full`} value={venueQ} onChange={e => setVenueQ(e.target.value)} placeholder={edit.venueName || 'Search venues, e.g. ONE LDN'} />
                                    </Field>
                                    {venues.length > 0 && (
                                        <div className="mt-2 rounded-xl border border-[#E6E6E1] divide-y divide-[#F4F4F1] overflow-hidden">
                                            {venues.map(v => (
                                                <button key={v.id} type="button" onClick={() => { set({ partner_id: v.id, venueName: v.name }); setVenueQ(''); setVenues([]); }}
                                                    className="w-full text-left px-4 py-2.5 text-[13px] hover:bg-[#FAFAF8]">
                                                    <b>{v.name}</b>{v.city ? <span className="text-[#999999]"> · {v.city}</span> : null}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="grid grid-cols-2 gap-3 mt-6">
                            <label className="flex items-center gap-3 p-4 rounded-2xl bg-[#FAFAF8] border border-[#EAEAE5] cursor-pointer">
                                <input type="checkbox" checked={!!edit.secret} onChange={e => set({ secret: e.target.checked })} className="w-4 h-4 accent-[#8B5CF6]" />
                                <span className="text-[12.5px] text-[#333333]"><b>Secret</b> · a sealed card until it starts</span>
                            </label>
                            <label className="flex items-center gap-3 p-4 rounded-2xl bg-[#FAFAF8] border border-[#EAEAE5] cursor-pointer">
                                <input type="checkbox" checked={!!edit.push} onChange={e => set({ push: e.target.checked })} className="w-4 h-4 accent-[#B8A800]" />
                                <span className="text-[12.5px] text-[#333333]"><b>Push</b> · tell everyone when it starts</span>
                            </label>
                        </div>
                        <div className="flex justify-end gap-3 mt-7">
                            <button className={btnQuiet} onClick={() => setEdit(null)}>Cancel</button>
                            <button className={btnGold} onClick={save} disabled={busy || backwards || (edit.kind === 'event_night' && !edit.partner_id)}>
                                {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <Confirm open={!!del} danger title={`Remove ${del?.name}?`} body="Points already boosted by it go back to normal on the board."
                confirmLabel="Remove" onCancel={() => setDel(null)} onConfirm={remove} />
        </>
    );
}

// ── Board ────────────────────────────────────────────────────────────────────

const PAGE = 50;
const flag = (code) => (code ? String.fromCodePoint(...[...code.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');

function BoardTab({ round, onBounty }) {
    const toast = useToast();
    const { user } = useAuth();
    const [q, setQ] = useState('');
    const [search, setSearch] = useState('');
    const [realOnly, setRealOnly] = useState(false);
    const [page, setPage] = useState(0);
    const [board, setBoard] = useState(null);
    const [exclusions, setExclusions] = useState([]);
    const [act, setAct] = useState(null); // { kind: 'exclude' | 'city', row }
    const [allRounds, setAllRounds] = useState(false);
    const [city, setCity] = useState('');
    const [hunted, setHunted] = useState(new Set()); // members with a live bounty on them
    const [adjusting, setAdjusting] = useState(null); // the row whose points are being corrected
    const [adjVersion, setAdjVersion] = useState(0); // bumps the adjustments list after a change
    const running = roundState(round).key === 'running';
    const started = roundState(round).key !== 'upcoming';

    const load = useCallback(async () => {
        const [b, x, h] = await Promise.all([
            supabase.rpc('admin_series_board', { p_slug: round.slug, p_offset: page * PAGE, p_limit: PAGE, p_real_only: realOnly, p_search: search || null }),
            supabase.from('series_exclusions').select('*, profiles(display_name, username)').or(`round_id.eq.${round.id},round_id.is.null`).order('created_at', { ascending: false }),
            supabase.rpc('admin_series_bounties', { p_slug: round.slug }),
        ]);
        if (b.error) toast.error(b.error.message);
        setBoard(b.data ?? { rows: [], total: 0, members: 0, pacers: 0, matches: 0 });
        setExclusions(x.data ?? []);
        // Before the bounties migration this errors: no tags, nothing else changes.
        setHunted(new Set((h.data ?? []).filter(v => v.status === 'live').map(v => v.target.user_id)));
    }, [round.slug, round.id, page, realOnly, search, toast]);
    useEffect(() => { load(); }, [load]);

    const exclude = async (reason) => {
        const { error } = await supabase.rpc('admin_series_exclude', { p_slug: round.slug, p_user: act.row.user_id, p_reason: reason, p_every_round: allRounds });
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, 'series_exclude', 'user', act.row.user_id, { round: allRounds ? 'all' : round.slug, reason });
        toast.success(`${act.row.name} is out of ${allRounds ? 'every round' : round.name}`);
        setAct(null);
        load();
    };
    const include = async (x) => {
        const { error } = await supabase.rpc('admin_series_include', { p_exclusion: x.id });
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, 'series_include', 'user', x.user_id, { round: x.round_id ? round.slug : 'all' });
        toast.success('Back on the board');
        load();
    };
    const setMemberCity = async () => {
        const { error } = await supabase.rpc('admin_series_set_city', { p_slug: round.slug, p_user: act.row.user_id, p_city: city.trim() || null });
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, 'series_set_city', 'user', act.row.user_id, { round: round.slug, city: city.trim() || null });
        toast.success(city.trim() ? `${act.row.name} now counts for ${city.trim()}` : `${act.row.name} is back on their gym’s city`);
        setAct(null);
        load();
    };

    const pages = board ? Math.max(1, Math.ceil(board.matches / PAGE)) : 1;
    return (
        <>
            <Section title="The board" blurb="Exactly what members see in the app, pacers included and marked. Pacers always stay under the real 3rd, so places 1–3 (gold) are always members: those are the paying places. Adjust corrects a member’s or a pacer’s points or moves them to a place, with a reason on the record.">
                <div className="flex items-center gap-3 mb-4 flex-wrap">
                    <form className="relative flex-1 min-w-[260px] max-w-md" onSubmit={e => { e.preventDefault(); setPage(0); setSearch(q.trim()); }}>
                        <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#AAAAAA]" />
                        <input className={`${input} w-full pl-11 h-11 bg-white`} value={q} onChange={e => setQ(e.target.value)} placeholder="Name, username or POWR ID, then Enter" />
                    </form>
                    <button className={realOnly ? btnGold : btnQuiet} onClick={() => { setPage(0); setRealOnly(v => !v); }}>
                        <UserCheck size={13} /> Members only
                    </button>
                    <button className={btnQuiet} onClick={load}><RefreshCw size={13} /> Refresh</button>
                    {board && <span className="text-[10px] uppercase tracking-[0.3em] text-[#999999] font-black ml-auto">
                        {fmtN(board.total)} on the board · {fmtN(board.members)} members · {fmtN(board.pacers)} pacers
                    </span>}
                </div>
                {!board ? <Loading /> : board.rows.length === 0 ? <Empty icon={Search} text={search ? `Nobody matches “${search}”` : 'Nobody on the board yet'} /> : (
                    <div className={`${card} overflow-hidden`}>
                        <table className="w-full text-[13px]">
                            <thead>
                                <tr className="text-[9.5px] font-black uppercase tracking-[0.22em] text-[#999999] border-b border-[#F0F0EC]">
                                    <th className="text-left px-6 py-3 w-20">Place</th>
                                    <th className="text-left px-2 py-3">Name</th>
                                    <th className="text-left px-2 py-3">City</th>
                                    <th className="text-right px-2 py-3">Today</th>
                                    <th className="text-right px-2 py-3">Days</th>
                                    <th className="text-right px-2 py-3">Points</th>
                                    <th className="px-6 py-3 w-[270px]" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F4F4F1]">
                                {board.rows.map(r => (
                                    <tr key={r.user_id} className={r.pacer ? 'text-[#AAAAAA]' : 'text-[#1A1A1A] hover:bg-[#FAFAF8]'}>
                                        <td className="px-6 py-3 tabular-nums font-mono">{!r.pacer && r.rank <= 3 ? <span className="font-bold text-[#B8A800]">{r.rank}</span> : r.rank}</td>
                                        <td className="px-2 py-3">
                                            <span className="mr-2">{flag(r.country)}</span>
                                            {r.pacer ? r.name : <Link to={`/admin/users/${r.user_id}`} className="font-medium hover:underline">{r.name}</Link>}
                                            {r.pacer && <span className="ml-2"><Pill color="#9CA3AF"><Bot size={10} /> Pacer</Pill></span>}
                                            {hunted.has(r.user_id) && <span className="ml-2"><Pill color="#E58A3A"><Crosshair size={10} /> Bounty</Pill></span>}
                                            {r.adjustments > 0 && <span className="ml-2" title={`${r.adjustments} adjustment${r.adjustments === 1 ? '' : 's'} by an admin`}><Pill color="#7C3AED"><SlidersHorizontal size={10} /> Adj {signed(r.adjusted)}</Pill></span>}
                                            {r.member_id && <span className="ml-2 text-[10.5px] font-mono text-[#AAAAAA]">{r.member_id}</span>}
                                        </td>
                                        <td className="px-2 py-3">{r.city ?? <span className="text-[#CCCCCC]">—</span>}</td>
                                        <td className="px-2 py-3 text-right tabular-nums">{r.today ? `+${r.today}` : ''}</td>
                                        <td className="px-2 py-3 text-right tabular-nums">{r.pacer ? '' : r.days}</td>
                                        <td className="px-2 py-3 text-right tabular-nums font-semibold">{fmtN(r.points)}</td>
                                        <td className="px-6 py-2 text-right whitespace-nowrap">
                                            {r.pacer && started && <button className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] hover:underline" onClick={() => setAdjusting(r)}>Adjust</button>}
                                            {!r.pacer && <>
                                                {started && <button className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] hover:underline mr-3" onClick={() => setAdjusting(r)}>Adjust</button>}
                                                {running && !hunted.has(r.user_id) && <button className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#C2410C] hover:underline mr-3" onClick={() => onBounty?.({ user_id: r.user_id, name: r.name, member_id: r.member_id, points: r.points, place: r.rank })}>Bounty</button>}
                                                <button className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#8a7600] hover:underline mr-3" onClick={() => { setCity(r.city ?? ''); setAct({ kind: 'city', row: r }); }}>City</button>
                                                <button className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#E11D48] hover:underline" onClick={() => { setAllRounds(false); setAct({ kind: 'exclude', row: r }); }}>Exclude</button>
                                            </>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <div className="flex items-center justify-between px-6 py-3 border-t border-[#F0F0EC]">
                            <span className="text-[11px] text-[#999999]">{fmtN(board.matches)} {search || realOnly ? 'matching' : 'rows'} · page {page + 1} of {pages}</span>
                            <div className="flex gap-2">
                                <button className={btnQuiet} onClick={() => setPage(p => p - 1)} disabled={page === 0}><ChevronLeft size={14} /></button>
                                <button className={btnQuiet} onClick={() => setPage(p => p + 1)} disabled={page + 1 >= pages}><ChevronRight size={14} /></button>
                            </div>
                        </div>
                    </div>
                )}
            </Section>

            <Section title="Excluded" blurb="Members taken out of this round (or every round): off the board, out of every count and never a winner.">
                {exclusions.length === 0 ? <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>Nobody.</div> : (
                    <div className={`${card} divide-y divide-[#F0F0EC]`}>
                        {exclusions.map(x => (
                            <div key={x.id} className="flex items-center gap-5 px-6 py-4">
                                <UserX size={16} className="text-[#E11D48] shrink-0" />
                                <div className="flex-1 min-w-0">
                                    <Link to={`/admin/users/${x.user_id}`} className="text-[13.5px] font-semibold text-[#1A1A1A] hover:underline">
                                        {x.profiles?.display_name || x.profiles?.username || x.user_id}
                                    </Link>
                                    <div className="text-[12px] text-[#888888]">{x.reason} · {x.round_id ? round.name : 'every round'} · {fmtWhen(x.created_at)}</div>
                                </div>
                                <button className={btnQuiet} onClick={() => include(x)}><UserCheck size={13} /> Put back</button>
                            </div>
                        ))}
                    </div>
                )}
            </Section>

            <AdjustmentsSection round={round} version={adjVersion}
                onOpen={(a) => setAdjusting({ user_id: a.user_id, name: a.name, member_id: a.member_id, pacer: !!a.pacer })}
                onChanged={() => { setAdjVersion(v => v + 1); load(); }} />

            {adjusting && !adjusting.pacer && <AdjustPanel round={round} row={adjusting} onClose={() => setAdjusting(null)}
                onChanged={() => { setAdjVersion(v => v + 1); load(); }} />}
            {adjusting?.pacer && <PacerAdjustPanel round={round} row={adjusting} onClose={() => setAdjusting(null)}
                onChanged={() => { setAdjVersion(v => v + 1); load(); }} />}

            <Confirm open={act?.kind === 'exclude'} danger title={`Exclude ${act?.row.name}?`}
                body="They leave the board, every count and every draw. Results already drawn aren’t touched: redraw those on Results."
                reasonLabel="Why" confirmLabel="Exclude" onCancel={() => setAct(null)} onConfirm={exclude}
                extra={<label className="flex items-center gap-2.5 mb-4 text-[12.5px] text-[#555555] cursor-pointer">
                    <input type="checkbox" checked={allRounds} onChange={e => setAllRounds(e.target.checked)} className="accent-[#E11D48]" /> From every round, not just {round.name}
                </label>} />
            <Confirm open={act?.kind === 'city'} title={`${act?.row.name}’s city`}
                body={`Which city they count for in ${round.name}. Leave it empty to go back to their gym’s city.`}
                confirmLabel="Save" onCancel={() => setAct(null)} onConfirm={setMemberCity}
                extra={<input autoFocus className={`${input} w-full`} value={city} onChange={e => setCity(e.target.value)} placeholder="e.g. Manchester" />} />
        </>
    );
}

// ── Adjustments ──────────────────────────────────────────────────────────────
//
// An admin corrects a member's Series points by hand: a workout that never
// tracked, or a move to a place. Server side: 20261129120000_series_adjustments.sql.
// Board only (the wallet stays on the member's profile), a reason on every
// change, and removed ones stay on the record.

/** The most one session of each pays (claim-points' top tier): the hint when an activity is picked. */
const ACT_PTS = { gym: 20, hiit: 20, running: 10, cycling: 10, swimming: 10, sports: 10, dance: 8, yoga: 6, walking: 5 };
const ACT_LABEL = { gym: 'Gym', hiit: 'HIIT', running: 'Run', cycling: 'Ride', swimming: 'Swim', sports: 'Sports', dance: 'Dance', yoga: 'Yoga', walking: 'Walk', sleep: 'Sleep' };
/** Why a session scored nothing on the board (admin_series_member's why_not). */
const WHY_NOT = {
    manual: { label: 'Logged by hand', note: 'The Series only scores tracked sessions.', color: '#C2410C' },
    flagged: { label: 'Flagged', note: 'Flagged sessions never score.', color: '#E11D48' },
    sleep: { label: 'Sleep', note: 'Sleep doesn’t score in the Series.', color: '#9CA3AF' },
    over_cap: { label: 'Over 2 h', note: 'Past 2 hours of non-walk sessions in a day, the rest don’t count.', color: '#C2410C' },
    no_points: { label: 'No points', note: 'It earned no points (too short, or the claim never landed).', color: '#9CA3AF' },
    not_counted: { label: 'Not counted', note: 'Outside the board’s rules.', color: '#9CA3AF' },
};
const signed = (n) => (n == null ? '' : n > 0 ? `+${n}` : `${n}`);
const fmtClock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: LONDON });
// Before 20261129120000 is applied the adjustment functions don't exist yet.
const adjNotApplied = (e) => /could not find the function|PGRST202|admin_series_(member|adjust)/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`);
const BLANK_ADJ = { pts: '', day: '', activity: '', countsDay: true, reason: '' };

function AdjustPanel({ round, row, onClose, onChanged }) {
    const toast = useToast();
    const { user } = useAuth();
    const [data, setData] = useState(null);
    const [loadErr, setLoadErr] = useState(null);
    const [mode, setMode] = useState('points'); // 'points' | 'place'
    const [form, setForm] = useState(BLANK_ADJ);
    const [target, setTarget] = useState('');
    const [priced, setPriced] = useState(null); // admin_series_points_for_place, or 'busy'
    const [busy, setBusy] = useState(false);
    const set = (patch) => setForm(f => ({ ...f, ...patch }));

    // The round's days so far (London), latest first: the days a correction can go on.
    const today = londonDay(new Date().toISOString());
    const first = londonDay(round.starts_at);
    const final = lastDay(round.ends_at);
    const days = useMemo(() => {
        const out = [];
        for (let d = first; d <= (today < final ? today : final); d = addDays(d, 1)) out.unshift(d);
        return out;
    }, [first, final, today]);
    useEffect(() => { setForm(f => (f.day ? f : { ...f, day: days[0] ?? '' })); }, [days]);

    const load = useCallback(async () => {
        const { data: d, error } = await supabase.rpc('admin_series_member', { p_slug: round.slug, p_user: row.user_id });
        if (error) { setLoadErr(error); setData(x => x ?? {}); return; }
        setLoadErr(null);
        setData(d);
    }, [round.slug, row.user_id]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const byDay = useMemo(() => Object.fromEntries((data?.days ?? []).map(d => [String(d.day).slice(0, 10), d])), [data]);
    const sessionsByDay = useMemo(() => {
        const m = {};
        for (const s of data?.sessions ?? []) (m[String(s.day).slice(0, 10)] ??= []).push(s);
        return m;
    }, [data]);
    const adjByDay = useMemo(() => {
        const m = {};
        for (const a of data?.adjustments ?? []) if (!a.removed_at) (m[String(a.day).slice(0, 10)] ??= []).push(a);
        return m;
    }, [data]);
    const momentsOn = (day) => (data?.moments ?? []).filter(m => londonDay(m.starts_at) <= day && day <= londonDay(new Date(new Date(m.ends_at).getTime() - 1).toISOString()));

    const st = data?.standing;
    const frozen = data?.results === 'confirmed';
    const n = parseInt(form.pts, 10);
    const valid = Number.isFinite(n) && n !== 0 && Math.abs(n) <= 1000 && form.reason.trim().length >= 3 && !!form.day;
    const dayPts = byDay[form.day]?.pts ?? 0;
    const tooMuch = Number.isFinite(n) && n < 0 && dayPts + n < 0;

    const price = async () => {
        const place = parseInt(target, 10);
        if (!Number.isFinite(place) || place < 1) { toast.error('Enter a place, 1 or more'); return; }
        setPriced('busy');
        const { data: r, error } = await supabase.rpc('admin_series_points_for_place', {
            p_slug: round.slug, p_user: row.user_id, p_place: place, p_members_only: false,
        });
        if (error) { setPriced(null); toast.error(sentence(rpcError(error))); return; }
        setPriced(r);
        if (r.ok && r.delta !== 0) takePlace(r.place, r.delta);
    };
    // A place move isn't a missed workout: no activity and no Draw day. A
    // take-away goes on the latest day that has enough points.
    const takePlace = (place, delta) => {
        let day = days[0];
        if (delta < 0) day = days.find(d => (byDay[d]?.pts ?? 0) >= -delta) ?? days[0];
        setForm(f => ({ ...f, pts: String(delta), day, activity: '', countsDay: false, reason: f.reason || `Moved to ${ordinal(place)}: ` }));
    };

    const apply = async () => {
        if (!valid) return;
        const verb = n > 0 ? `Add ${n} Series points to` : `Take ${-n} Series points from`;
        if (!window.confirm(`${verb} ${row.name} on ${fmtDay(form.day)}?\n\nReason: ${form.reason.trim()}\n\nThe board moves straight away. Their wallet doesn’t change.`)) return;
        setBusy(true);
        try {
            const countsDay = n > 0 && form.countsDay;
            const { data: r, error } = await supabase.rpc('admin_series_adjust', {
                p_slug: round.slug, p_user: row.user_id, p_points: n, p_day: form.day,
                p_reason: form.reason.trim(), p_activity: form.activity || null, p_counts_day: countsDay,
            });
            if (error) { toast.error(sentence(rpcError(error))); return; }
            await logAction(user.id, 'series_adjust', 'user', row.user_id, {
                round: round.slug, adjustment: r.adjustment_id, points: n, day: form.day, activity: form.activity || null,
                counts_day: countsDay, reason: form.reason.trim(), via: mode,
                place: mode === 'place' && priced && priced !== 'busy' ? priced.place : null,
                now: { points: r.points, rank: r.rank, real_rank: r.real_rank },
            });
            toast.success(`${signed(n)} for ${row.name}: now ${r.rank ? ordinal(r.rank) : 'off the board'}, ${fmtN(r.points)} pts`);
            if (r.results_drawn) toast.info('Results are drawn but not confirmed: settle again on Results so they pick this up.');
            setForm(f => ({ ...BLANK_ADJ, day: f.day }));
            setPriced(null);
            setTarget('');
            load();
            onChanged?.();
        } finally {
            setBusy(false);
        }
    };

    const remove = async (a) => {
        const why = window.prompt(`Remove ${signed(a.points)} on ${fmtDay(a.day)} (“${a.reason}”) from ${row.name}? Their points go back.\n\nWhy? (optional)`);
        if (why === null) return;
        const { data: r, error } = await supabase.rpc('admin_series_remove_adjustment', { p_id: a.id, p_reason: why.trim() || null });
        if (error) { toast.error(sentence(rpcError(error))); return; }
        await logAction(user.id, 'series_adjust_removed', 'user', row.user_id, {
            round: round.slug, adjustment: a.id, points: a.points, day: a.day, reason: a.reason, why: why.trim() || null,
            now: { points: r.points, rank: r.rank, real_rank: r.real_rank },
        });
        toast.success(`Removed: ${row.name} is ${r.rank ? `${ordinal(r.rank)} on the board` : 'off the board'}, ${fmtN(r.points)} pts`);
        if (r.results_drawn) toast.info('Results are drawn but not confirmed: settle again on Results so they pick this up.');
        load();
        onChanged?.();
    };

    const member = data?.member;
    const adjs = data?.adjustments ?? [];
    return (
        <div className="fixed inset-0 z-[200] bg-black/40 flex items-start justify-center p-6 overflow-y-auto" onClick={onClose}>
            <div className={`${card} w-full max-w-6xl my-6 shadow-2xl`} onClick={e => e.stopPropagation()}>
                {/* Who, and where they stand */}
                <div className="flex items-start gap-4 px-7 pt-6 pb-5 border-b border-[#F0F0EC]">
                    <div className="w-11 h-11 rounded-full bg-[#7C3AED]/10 text-[#6D28D9] flex items-center justify-center shrink-0"><SlidersHorizontal size={18} /></div>
                    <div className="flex-1 min-w-0">
                        <div className="text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999] mb-1">Adjust · {round.name}</div>
                        <div className="text-xl font-bold text-[#1A1A1A] tracking-tight">
                            <Link to={`/admin/users/${row.user_id}`} className="hover:underline">{member?.name ?? row.name}</Link>
                            {(member?.member_id ?? row.member_id) && <span className="ml-2.5 text-[12px] font-mono font-normal text-[#AAAAAA]">{member?.member_id ?? row.member_id}</span>}
                        </div>
                        {st ? (
                            <div className="text-[12.5px] text-[#666666] mt-1">
                                {st.rank ? <><b className="text-[#1A1A1A]">{ordinal(st.rank)}</b> of {fmtN(st.board)}{st.rank <= 3 ? ' (a paying place)' : ''}</> : 'Hidden from leaderboards, so no place'}
                                {' · '}<b className="text-[#1A1A1A]">{fmtN(st.points)}</b> Series pts{st.adjusted ? ` (${signed(st.adjusted)} adjusted)` : ''}
                                {' · '}{st.days} of {data.draw_days} days for The Draw{st.days >= data.draw_days ? ' ✓' : ''}
                            </div>
                        ) : data && !loadErr ? (
                            <div className="text-[12.5px] text-[#E11D48] mt-1">
                                Not on this round’s board{member?.excluded ? `: excluded (${member.excluded})` : member?.demo ? ': a demo account' : !member?.joined_at ? ': they haven’t joined this season' : ''}.
                            </div>
                        ) : null}
                    </div>
                    <button className={btnQuiet} onClick={onClose}><X size={13} /> Close</button>
                </div>

                {loadErr && (
                    <div className="mx-7 mt-5 flex items-start gap-2.5 px-5 py-4 rounded-2xl border border-[#F43F5E]/30 bg-[#FFF1F2] text-[13px] text-[#BE123C]">
                        <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                        <span>{adjNotApplied(loadErr)
                            ? <>Adjustments aren’t switched on in this database yet: the <b>series_adjustments</b> migration (20261129120000) hasn’t been applied.</>
                            : <>Couldn’t load {row.name}’s round: {loadErr.message}</>}</span>
                    </div>
                )}

                {!data ? <div className="p-7"><Loading /></div> : (
                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] gap-0">
                        {/* The change */}
                        <div className="px-7 py-6 lg:border-r border-[#F0F0EC]">
                            {frozen ? (
                                <p className="text-[12.5px] text-[#9A3412] bg-[#FFF7ED] border border-[#F97316]/30 rounded-2xl px-4 py-3">
                                    {round.name}’s results are confirmed, so its board is final. To change a winner, redraw them on Results.
                                </p>
                            ) : !st ? (
                                <p className="text-[12.5px] text-[#999999]">Only a member on this round’s board can be adjusted.</p>
                            ) : (
                                <>
                                    <div className="flex gap-1.5 mb-5 p-1 bg-[#F4F4F1] rounded-xl">
                                        {[['points', 'Add or take points', SlidersHorizontal], ['place', 'Move to a place', ArrowUpDown]].map(([k, label, Icon]) => (
                                            <button key={k} onClick={() => { setMode(k); setPriced(null); }}
                                                className={`flex-1 flex items-center justify-center gap-2 h-9 rounded-lg text-[10.5px] font-bold uppercase tracking-[0.14em] transition-all ${mode === k ? 'bg-white text-[#1A1A1A] shadow-sm' : 'text-[#888888] hover:text-[#1A1A1A]'}`}>
                                                <Icon size={13} /> {label}
                                            </button>
                                        ))}
                                    </div>

                                    {mode === 'place' && (
                                        <div className="mb-5 pb-5 border-b border-[#F0F0EC]">
                                            <div className="flex flex-wrap items-end gap-2">
                                                <Field label="To place">
                                                    <input type="number" min={1} className={`${input} w-20`} value={target} autoFocus
                                                        onChange={e => { setTarget(e.target.value); setPriced(null); }}
                                                        onKeyDown={e => { if (e.key === 'Enter') price(); }} placeholder={String(st.rank ?? '')} />
                                                </Field>
                                                <button className={`${btnQuiet} flex-1`} onClick={price} disabled={!target || priced === 'busy'}>
                                                    {priced === 'busy' ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowUpDown size={13} />} Work it out
                                                </button>
                                            </div>
                                            <p className="text-[11px] text-[#999999] mt-2 leading-snug">
                                                The place members see in the app. Worked out from the board as it is now: people keep logging and pacers re-pace, so a place is where they start from, not where they finish.
                                            </p>
                                            {priced && priced !== 'busy' && (
                                                <div className="mt-3 px-4 py-3 rounded-2xl bg-[#F5F3FF] border border-[#7C3AED]/20 text-[12.5px] text-[#4C1D95]">
                                                    {priced.ok ? (
                                                        priced.delta === 0
                                                            ? <>They’re already {ordinal(priced.place)}.</>
                                                            : <>{ordinal(priced.from)} → <b>{ordinal(priced.place)}</b>: <b>{signed(priced.delta)}</b> Series pts ({fmtN(priced.points_now)} → {fmtN(priced.points)}). Filled in below.</>
                                                    ) : (
                                                        <>
                                                            No room at {ordinal(priced.place)}: the two around it are level on {fmtN(priced.ahead?.points)} pts, so nobody can sit between them.
                                                            {priced.options?.length > 0 && <span className="flex gap-2 mt-2 flex-wrap">
                                                                {priced.options.map(o => (
                                                                    <button key={o.place} className={btnQuiet} onClick={() => { setTarget(String(o.place)); setPriced({ ...priced, ok: true, place: o.place, points: o.points, delta: o.delta }); if (o.delta !== 0) takePlace(o.place, o.delta); }}>
                                                                        {ordinal(o.place)} · {signed(o.delta) || '±0'}
                                                                    </button>
                                                                ))}
                                                            </span>}
                                                        </>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-3">
                                        <Field label="Series points" hint="A minus number takes points away.">
                                            <input type="number" className={input} value={form.pts} placeholder="e.g. 20"
                                                onChange={e => set({ pts: e.target.value })} />
                                        </Field>
                                        <Field label="Day it belongs to">
                                            <select className={input} value={form.day} onChange={e => set({ day: e.target.value })}>
                                                {days.map(d => <option key={d} value={d}>{fmtDay(d)} · {fmtN(byDay[d]?.pts ?? 0)} pts</option>)}
                                            </select>
                                        </Field>
                                        <Field label="Instead of" hint={form.activity ? `One ${ACT_LABEL[form.activity].toLowerCase()} pays up to ${ACT_PTS[form.activity]}.` : 'The workout that didn’t track (optional).'}>
                                            <select className={input} value={form.activity}
                                                onChange={e => { const a = e.target.value; set({ activity: a, ...(a && !form.pts ? { pts: String(ACT_PTS[a]) } : {}) }); }}>
                                                <option value="">No activity</option>
                                                {Object.keys(ACT_PTS).map(k => <option key={k} value={k}>{ACT_LABEL[k]}</option>)}
                                            </select>
                                        </Field>
                                        <div className="flex items-end pb-2.5">
                                            <label className={`flex items-center gap-2.5 text-[12px] cursor-pointer ${n < 0 ? 'text-[#CCCCCC]' : 'text-[#555555]'}`}>
                                                <input type="checkbox" checked={n < 0 ? false : form.countsDay} disabled={n < 0}
                                                    onChange={e => set({ countsDay: e.target.checked })} className="accent-[#7C3AED]" />
                                                Counts as a day logged for The Draw
                                            </label>
                                        </div>
                                    </div>
                                    {momentsOn(form.day).length > 0 && (
                                        <p className="mt-3 text-[11.5px] text-[#6D28D9]">
                                            {fmtDay(form.day)} had {momentsOn(form.day).map(m => `${m.name} ×${Number(m.multiplier)} ${fmtClock(m.starts_at)}–${fmtClock(m.ends_at)}${m.activities?.length ? ` (${m.activities.map(a => ACT_LABEL[a] ?? a).join(', ')})` : ''}`).join(' · ')}. Adjustments aren’t multiplied: if the missed workout fell inside, enter the boosted amount.
                                        </p>
                                    )}
                                    <div className="mt-3">
                                        <Field label="Reason">
                                            <input className={`${input} w-full`} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter') apply(); }}
                                                placeholder="e.g. Sun 22 Nov run didn’t sync from Garmin (email 28 Nov)" />
                                        </Field>
                                    </div>
                                    {tooMuch && <p className="mt-2 text-[11.5px] text-[#E11D48]">They have {fmtN(dayPts)} pts on {fmtDay(form.day)}: take {fmtN(dayPts)} at most from that day.</p>}
                                    <button className={`${btnGold} w-full mt-4`} disabled={!valid || tooMuch || busy} onClick={apply}>
                                        {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />}
                                        {Number.isFinite(n) && n !== 0 ? `${n > 0 ? 'Add' : 'Take'} ${Math.abs(n)} pts ${n > 0 ? 'on' : 'from'} ${fmtDay(form.day)}` : 'Apply'}
                                    </button>
                                    <p className="text-[11px] text-[#999999] mt-3 leading-snug">
                                        Board only: the board, the app’s drawer, The Draw’s day count, bounties and results all use it; their wallet doesn’t change.
                                        To give them spendable points too, use Adjust points on <Link to={`/admin/users/${row.user_id}`} className="underline">their profile</Link>.
                                    </p>
                                </>
                            )}

                            {/* This member's adjustments */}
                            <div className="mt-7">
                                <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-2">Adjustments{adjs.length ? ` · ${adjs.length}` : ''}</div>
                                {adjs.length === 0 ? <p className="text-[12px] text-[#AAAAAA]">None yet.</p> : (
                                    <div className="divide-y divide-[#F0F0EC] border border-[#F0F0EC] rounded-2xl">
                                        {adjs.map(a => (
                                            <div key={a.id} className={`flex items-start gap-3 px-4 py-3 ${a.removed_at ? 'opacity-50' : ''}`}>
                                                <span className={`w-12 shrink-0 text-right tabular-nums font-semibold text-[13px] ${a.points > 0 ? 'text-[#047857]' : 'text-[#BE123C]'} ${a.removed_at ? 'line-through' : ''}`}>{signed(a.points)}</span>
                                                <div className="flex-1 min-w-0 text-[12px] text-[#555555]">
                                                    <div className="text-[#1A1A1A]">{a.reason}</div>
                                                    <div className="text-[11px] text-[#999999]">
                                                        {fmtDay(a.day)}{a.activity ? ` · ${ACT_LABEL[a.activity] ?? a.activity}` : ''}{a.points > 0 && a.counts_day ? ' · Draw day' : ''} · {a.by ?? 'admin'}, {fmtWhen(a.created_at)}
                                                        {a.removed_at && <> · removed by {a.removed_by ?? 'admin'}, {fmtWhen(a.removed_at)}{a.removed_reason ? ` (${a.removed_reason})` : ''}</>}
                                                    </div>
                                                </div>
                                                {!a.removed_at && !frozen && <button className="text-[#AAAAAA] hover:text-[#E11D48] shrink-0" title="Remove" onClick={() => remove(a)}><Undo2 size={14} /></button>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Their round, day by day */}
                        <div className="px-7 py-6 max-h-[78vh] overflow-y-auto">
                            <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-1">Their round, day by day</div>
                            <p className="text-[11.5px] text-[#999999] mb-4 leading-snug">Every session that started in the round, what it earned and what the board counted. A day with nothing here means nothing reached us.</p>
                            <div className="flex items-center gap-2.5 px-4 mb-1.5 text-[9px] font-black uppercase tracking-[0.18em] text-[#BBBBBB]">
                                <span className="w-10">Start</span><span className="w-28">Activity</span><span className="w-16">Source</span>
                                <span className="w-14 text-right">Wallet</span><span className="w-12 text-right">Series</span>
                            </div>
                            <div className="space-y-3">
                                {days.map(d => {
                                    const ss = sessionsByDay[d] ?? [];
                                    const aa = adjByDay[d] ?? [];
                                    const info = byDay[d];
                                    const pick = !frozen && st ? () => set({ day: d }) : undefined;
                                    return (
                                        <div key={d} className={`rounded-2xl border ${form.day === d ? 'border-[#7C3AED]/40 bg-[#FAF8FF]' : 'border-[#F0F0EC]'}`}>
                                            <button type="button" onClick={pick} disabled={!pick}
                                                className="w-full flex items-center gap-3 px-4 py-2.5 text-left disabled:cursor-default">
                                                <span className="text-[12.5px] font-semibold text-[#1A1A1A] w-28">{fmtDay(d)}</span>
                                                {info?.paid && <span title="Counts as a day logged for The Draw"><Ticket size={12} className="text-[#B8A800]" /></span>}
                                                <span className="ml-auto text-[12.5px] tabular-nums font-semibold text-[#1A1A1A]">{info ? `${fmtN(info.pts)} pts` : <span className="text-[#CCCCCC] font-normal">nothing</span>}</span>
                                            </button>
                                            {(ss.length > 0 || aa.length > 0) && (
                                                <div className="px-4 pb-3 space-y-1">
                                                    {ss.map(s => {
                                                        const why = s.why_not ? WHY_NOT[s.why_not] : null;
                                                        return (
                                                            <div key={s.id} className="flex items-center gap-2.5 text-[11.5px]" title={why?.note ?? (s.boosted ? 'Boosted by a moment' : 'Counted')}>
                                                                <span className="tabular-nums text-[#999999] w-10">{fmtClock(s.started_at)}</span>
                                                                <span className={`w-28 truncate ${why ? 'text-[#999999]' : 'text-[#1A1A1A]'}`}>{ACT_LABEL[s.type] ?? s.type} · {s.minutes} min</span>
                                                                <span className="text-[10px] uppercase tracking-[0.1em] text-[#AAAAAA] w-16 truncate">{s.verification}</span>
                                                                <span className="tabular-nums text-[#999999] w-14 text-right" title="Wallet points">{s.wallet_pts} pts</span>
                                                                <span className="tabular-nums w-12 text-right font-semibold" style={{ color: why ? '#CCCCCC' : '#1A1A1A' }} title="Series points">{why ? '0' : s.series_pts}</span>
                                                                {why ? <span className="text-[10px] font-bold uppercase tracking-[0.1em]" style={{ color: why.color }}>{why.label}{s.why_not === 'flagged' && s.flag_reason ? `: ${s.flag_reason}` : ''}</span>
                                                                    : s.boosted ? <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#6D28D9]">Boosted</span> : null}
                                                            </div>
                                                        );
                                                    })}
                                                    {aa.map(a => (
                                                        <div key={a.id} className="flex items-center gap-2.5 text-[11.5px]">
                                                            <span className="w-10" />
                                                            <span className="w-28 truncate text-[#6D28D9]">Adjusted{a.activity ? ` · ${ACT_LABEL[a.activity] ?? a.activity}` : ''}</span>
                                                            <span className="w-16" />
                                                            <span className="w-14" />
                                                            <span className={`tabular-nums w-12 text-right font-semibold ${a.points > 0 ? 'text-[#047857]' : 'text-[#BE123C]'}`}>{signed(a.points)}</span>
                                                            <span className="text-[11px] text-[#999999] truncate">{a.reason}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * A pacer's points or place, by hand (20261130120000). Board only: pacers are
 * never in the Draw, a title or a result. An adjustment goes on top of their
 * plan and their own cap, and a pacer always stays under the real 3rd.
 */
function PacerAdjustPanel({ round, row, onClose, onChanged }) {
    const toast = useToast();
    const { user } = useAuth();
    const [data, setData] = useState(null);
    const [loadErr, setLoadErr] = useState(null);
    const [mode, setMode] = useState('place'); // 'place' | 'points'
    const [form, setForm] = useState({ pts: '', day: '', reason: '' });
    const [target, setTarget] = useState('');
    const [priced, setPriced] = useState(null);
    const [busy, setBusy] = useState(false);
    const set = (patch) => setForm(f => ({ ...f, ...patch }));

    const today = londonDay(new Date().toISOString());
    const first = londonDay(round.starts_at);
    const final = lastDay(round.ends_at);
    const days = useMemo(() => {
        const out = [];
        for (let d = first; d <= (today < final ? today : final); d = addDays(d, 1)) out.unshift(d);
        return out;
    }, [first, final, today]);
    useEffect(() => { setForm(f => (f.day ? f : { ...f, day: days[0] ?? '' })); }, [days]);

    const load = useCallback(async () => {
        const { data: d, error } = await supabase.rpc('admin_series_pacer', { p_slug: round.slug, p_pacer: row.user_id });
        if (error) { setLoadErr(error); setData(x => x ?? {}); return; }
        setLoadErr(null);
        setData(d);
    }, [round.slug, row.user_id]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const st = data?.standing;
    const sums = data?.sums;
    const frozen = data?.results === 'confirmed';
    const room = sums ? Math.max(0, sums.ceiling - sums.raw) : 0;
    const n = parseInt(form.pts, 10);
    const tooHigh = Number.isFinite(n) && n > 0 && sums && n > room;
    const valid = Number.isFinite(n) && n !== 0 && Math.abs(n) <= 1000 && form.reason.trim().length >= 3 && !!form.day && !tooHigh;
    const notApplied = loadErr && /could not find the function|PGRST202|admin_series_pacer/i.test(`${loadErr.code ?? ''} ${loadErr.message ?? ''}`);

    const price = async () => {
        const place = parseInt(target, 10);
        if (!Number.isFinite(place) || place < 1) { toast.error('Enter a place, 1 or more'); return; }
        setPriced('busy');
        const { data: r, error } = await supabase.rpc('admin_series_points_for_place', {
            p_slug: round.slug, p_user: row.user_id, p_place: place, p_members_only: false,
        });
        if (error) { setPriced(null); toast.error(sentence(rpcError(error))); return; }
        setPriced(r);
        if (r.ok && r.delta !== 0) takePlace(r.place, r.delta);
    };
    const takePlace = (place, delta) => {
        setForm(f => ({ ...f, pts: String(delta), day: days[0], reason: f.reason || `Moved to ${ordinal(place)} on the board: ` }));
    };

    const apply = async () => {
        if (!valid) return;
        const verb = n > 0 ? `Add ${n} points to` : `Take ${-n} points from`;
        if (!window.confirm(`${verb} the pacer ${row.name} on ${fmtDay(form.day)}?\n\nReason: ${form.reason.trim()}\n\nThe board moves straight away. Pacers stay under the real 3rd and are never in a prize.`)) return;
        setBusy(true);
        try {
            const { data: r, error } = await supabase.rpc('admin_series_adjust_pacer', {
                p_slug: round.slug, p_pacer: row.user_id, p_points: n, p_day: form.day, p_reason: form.reason.trim(),
            });
            if (error) { toast.error(sentence(rpcError(error))); return; }
            await logAction(user.id, 'series_pacer_adjust', 'series_pacer', row.user_id, {
                round: round.slug, adjustment: r.adjustment_id, name: row.name, points: n, day: form.day, reason: form.reason.trim(), via: mode,
                place: mode === 'place' && priced && priced !== 'busy' ? priced.place : null,
                now: { points: r.points, rank: r.rank },
            });
            toast.success(`${signed(n)} for ${row.name}: now ${ordinal(r.rank)} on the board, ${fmtN(r.points)} pts`);
            setForm(f => ({ pts: '', reason: '', day: f.day }));
            setPriced(null);
            setTarget('');
            load();
            onChanged?.();
        } finally {
            setBusy(false);
        }
    };

    const remove = async (a) => {
        const why = window.prompt(`Remove ${signed(a.points)} on ${fmtDay(a.day)} (“${a.reason}”) from the pacer ${row.name}?\n\nWhy? (optional)`);
        if (why === null) return;
        const { data: r, error } = await supabase.rpc('admin_series_remove_adjustment', { p_id: a.id, p_reason: why.trim() || null });
        if (error) { toast.error(sentence(rpcError(error))); return; }
        await logAction(user.id, 'series_adjust_removed', 'series_pacer', row.user_id, {
            round: round.slug, adjustment: a.id, name: row.name, points: a.points, day: a.day, reason: a.reason, why: why.trim() || null,
            now: { points: r.points, rank: r.rank },
        });
        toast.success(`Removed: ${row.name} is ${r.rank ? `${ordinal(r.rank)} on the board` : 'off the board'}, ${fmtN(r.points)} pts`);
        load();
        onChanged?.();
    };

    const adjs = data?.adjustments ?? [];
    const planDays = [...(data?.days ?? [])].reverse();
    return (
        <div className="fixed inset-0 z-[200] bg-black/40 flex items-start justify-center p-6 overflow-y-auto" onClick={onClose}>
            <div className={`${card} w-full max-w-5xl my-6 shadow-2xl`} onClick={e => e.stopPropagation()}>
                <div className="flex items-start gap-4 px-7 pt-6 pb-5 border-b border-[#F0F0EC]">
                    <div className="w-11 h-11 rounded-full bg-[#9CA3AF]/15 text-[#6B7280] flex items-center justify-center shrink-0"><Bot size={18} /></div>
                    <div className="flex-1 min-w-0">
                        <div className="text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999] mb-1">Adjust a pacer · {round.name}</div>
                        <div className="text-xl font-bold text-[#1A1A1A] tracking-tight flex items-center gap-2.5">
                            <span>{flag(data?.pacer?.country)} {data?.pacer?.name ?? row.name}</span>
                            <Pill color="#9CA3AF"><Bot size={10} /> Pacer</Pill>
                        </div>
                        {st ? (
                            <div className="text-[12.5px] text-[#666666] mt-1">
                                <b className="text-[#1A1A1A]">{ordinal(st.rank)}</b> on the board of {fmtN(st.board)} · <b className="text-[#1A1A1A]">{fmtN(st.points)}</b> pts{st.adjusted ? ` (${signed(st.adjusted)} adjusted)` : ''}
                                {data.pacer?.city ? ` · ${data.pacer.city}` : ''} · never in the Draw or a prize
                            </div>
                        ) : data && !loadErr ? (
                            <div className="text-[12.5px] text-[#E11D48] mt-1">Not on the board right now: switched off, or their seat went to a member.</div>
                        ) : null}
                    </div>
                    <button className={btnQuiet} onClick={onClose}><X size={13} /> Close</button>
                </div>

                {loadErr && (
                    <div className="mx-7 mt-5 flex items-start gap-2.5 px-5 py-4 rounded-2xl border border-[#F43F5E]/30 bg-[#FFF1F2] text-[13px] text-[#BE123C]">
                        <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                        <span>{notApplied
                            ? <>Pacer adjustments aren’t switched on in this database yet: the <b>series_pacer_adjustments</b> migration (20261130120000) hasn’t been applied.</>
                            : <>Couldn’t load {row.name}: {loadErr.message}</>}</span>
                    </div>
                )}

                {!data ? <div className="p-7"><Loading /></div> : (
                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
                        <div className="px-7 py-6 lg:border-r border-[#F0F0EC]">
                            {frozen ? (
                                <p className="text-[12.5px] text-[#9A3412] bg-[#FFF7ED] border border-[#F97316]/30 rounded-2xl px-4 py-3">{round.name}’s results are confirmed, so its board is final.</p>
                            ) : !st ? (
                                <p className="text-[12.5px] text-[#999999]">Only a pacer on the board can be adjusted.</p>
                            ) : (
                                <>
                                    <div className="flex gap-1.5 mb-5 p-1 bg-[#F4F4F1] rounded-xl">
                                        {[['place', 'Move to a place', ArrowUpDown], ['points', 'Add or take points', SlidersHorizontal]].map(([k, label, Icon]) => (
                                            <button key={k} onClick={() => { setMode(k); setPriced(null); }}
                                                className={`flex-1 flex items-center justify-center gap-2 h-9 rounded-lg text-[10.5px] font-bold uppercase tracking-[0.14em] transition-all ${mode === k ? 'bg-white text-[#1A1A1A] shadow-sm' : 'text-[#888888] hover:text-[#1A1A1A]'}`}>
                                                <Icon size={13} /> {label}
                                            </button>
                                        ))}
                                    </div>

                                    {mode === 'place' && (
                                        <div className="mb-5 pb-5 border-b border-[#F0F0EC]">
                                            <div className="flex flex-wrap items-end gap-2">
                                                <Field label="To place">
                                                    <input type="number" min={4} className={`${input} w-24`} value={target} autoFocus
                                                        onChange={e => { setTarget(e.target.value); setPriced(null); }}
                                                        onKeyDown={e => { if (e.key === 'Enter') price(); }} placeholder={String(st.rank ?? '')} />
                                                </Field>
                                                <button className={`${btnQuiet} flex-1`} onClick={price} disabled={!target || priced === 'busy'}>
                                                    {priced === 'busy' ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowUpDown size={13} />} Work it out
                                                </button>
                                            </div>
                                            <p className="text-[11px] text-[#999999] mt-2 leading-snug">
                                                The place members see in the app. Places 1–3 are always members: a pacer stays under the real 3rd. Worked out from the board as it is now; people keep logging and pacers keep to their plan, so it moves.
                                            </p>
                                            {priced && priced !== 'busy' && (
                                                <div className="mt-3 px-4 py-3 rounded-2xl bg-[#F5F3FF] border border-[#7C3AED]/20 text-[12.5px] text-[#4C1D95]">
                                                    {priced.ok ? (
                                                        priced.delta === 0
                                                            ? <>They’re already {ordinal(priced.place)}.</>
                                                            : <>{ordinal(priced.from)} → <b>{ordinal(priced.place)}</b>: <b>{signed(priced.delta)}</b> pts ({fmtN(priced.points_now)} → {fmtN(priced.points)}). Filled in below.</>
                                                    ) : (
                                                        <>
                                                            {priced.why === 'ceiling'
                                                                ? <>{ordinal(priced.place)} is out of reach: a pacer stays under the real 3rd ({fmtN((priced.ceiling ?? 0) + 1)} pts).</>
                                                                : <>No room at {ordinal(priced.place)}: the two around it are level on {fmtN(priced.ahead?.points)} pts.</>}
                                                            {priced.options?.length > 0 && <span className="flex gap-2 mt-2 flex-wrap">
                                                                {priced.options.map(o => (
                                                                    <button key={o.place} className={btnQuiet} onClick={() => { setTarget(String(o.place)); setPriced({ ...priced, ok: true, place: o.place, points: o.points, delta: o.delta }); if (o.delta !== 0) takePlace(o.place, o.delta); }}>
                                                                        {ordinal(o.place)} · {signed(o.delta) || '±0'}
                                                                    </button>
                                                                ))}
                                                            </span>}
                                                        </>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-3">
                                        <Field label="Points" hint={sums ? `Up to ${signed(room) || '+0'} (under the real 3rd).` : undefined}>
                                            <input type="number" className={input} value={form.pts} placeholder="e.g. 10" onChange={e => set({ pts: e.target.value })} />
                                        </Field>
                                        <Field label="Day" hint="Today moves their +today; an earlier day doesn’t.">
                                            <select className={input} value={form.day} onChange={e => set({ day: e.target.value })}>
                                                {days.map(d => <option key={d} value={d}>{fmtDay(d)}</option>)}
                                            </select>
                                        </Field>
                                    </div>
                                    <div className="mt-3">
                                        <Field label="Reason">
                                            <input className={`${input} w-full`} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })}
                                                onKeyDown={e => { if (e.key === 'Enter') apply(); }} placeholder="e.g. Sat level with a member on 120, moved down" />
                                        </Field>
                                    </div>
                                    {tooHigh && <p className="mt-2 text-[11.5px] text-[#E11D48]">Pacers stay under the real 3rd ({fmtN(sums.ceiling + 1)} pts): {room > 0 ? `add ${room} at most.` : 'this one is already as high as a pacer can go.'}</p>}
                                    <button className={`${btnGold} w-full mt-4`} disabled={!valid || busy} onClick={apply}>
                                        {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Check size={13} />}
                                        {Number.isFinite(n) && n !== 0 ? `${n > 0 ? 'Add' : 'Take'} ${Math.abs(n)} pts ${n > 0 ? 'on' : 'from'} ${fmtDay(form.day)}` : 'Apply'}
                                    </button>
                                </>
                            )}

                            <div className="mt-7">
                                <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-2">Adjustments{adjs.length ? ` · ${adjs.length}` : ''}</div>
                                {adjs.length === 0 ? <p className="text-[12px] text-[#AAAAAA]">None yet.</p> : (
                                    <div className="divide-y divide-[#F0F0EC] border border-[#F0F0EC] rounded-2xl">
                                        {adjs.map(a => (
                                            <div key={a.id} className={`flex items-start gap-3 px-4 py-3 ${a.removed_at ? 'opacity-50' : ''}`}>
                                                <span className={`w-12 shrink-0 text-right tabular-nums font-semibold text-[13px] ${a.points > 0 ? 'text-[#047857]' : 'text-[#BE123C]'} ${a.removed_at ? 'line-through' : ''}`}>{signed(a.points)}</span>
                                                <div className="flex-1 min-w-0 text-[12px] text-[#555555]">
                                                    <div className="text-[#1A1A1A]">{a.reason}</div>
                                                    <div className="text-[11px] text-[#999999]">
                                                        {fmtDay(a.day)} · {a.by ?? 'admin'}, {fmtWhen(a.created_at)}
                                                        {a.removed_at && <> · removed by {a.removed_by ?? 'admin'}, {fmtWhen(a.removed_at)}{a.removed_reason ? ` (${a.removed_reason})` : ''}</>}
                                                    </div>
                                                </div>
                                                {!a.removed_at && !frozen && <button className="text-[#AAAAAA] hover:text-[#E11D48] shrink-0" title="Remove" onClick={() => remove(a)}><Undo2 size={14} /></button>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* How their points are made */}
                        <div className="px-7 py-6 max-h-[78vh] overflow-y-auto">
                            <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-3">How their points are made</div>
                            {sums && (
                                <div className="rounded-2xl border border-[#F0F0EC] divide-y divide-[#F0F0EC] text-[12.5px] mb-6">
                                    {[
                                        ['Their plan so far', fmtN(sums.planned), 'Planned workouts that have landed by now.'],
                                        ['Kept under their own cap', fmtN(sums.base), `Each pacer tops out at a share of the real 3rd (theirs is ${Math.round((data.pacer?.cap ?? 0) * 100)}%), so they don’t bunch.`],
                                        ['Adjustments', signed(sums.adjusted) || '0', 'Yours, on top.'],
                                        ['Under the real 3rd', `${fmtN(sums.ceiling)} max`, `The real 3rd has ${fmtN(sums.ceiling + 1)}: no pacer goes level or above.`],
                                        ['On the board', fmtN(st?.points), null],
                                    ].map(([k, v, note]) => (
                                        <div key={k} className="flex items-baseline gap-4 px-4 py-2.5">
                                            <div className="flex-1 min-w-0">
                                                <div className="text-[#1A1A1A]">{k}</div>
                                                {note && <div className="text-[11px] text-[#999999]">{note}</div>}
                                            </div>
                                            <div className="tabular-nums font-semibold text-[#1A1A1A]">{v}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-2">Their plan, day by day</div>
                            <div className="space-y-1">
                                {planDays.map(d => (
                                    <div key={d.n} className="flex items-center gap-3 px-4 py-2 rounded-xl border border-[#F0F0EC] text-[12px]">
                                        <span className="w-28 text-[#1A1A1A] font-medium">{fmtDay(d.day)}</span>
                                        <span className="text-[#999999]">at {String(Math.floor(d.at_min / 60)).padStart(2, '0')}:{String(d.at_min % 60).padStart(2, '0')}</span>
                                        {!d.landed && <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#AAAAAA]">later today</span>}
                                        <span className="ml-auto tabular-nums font-semibold text-[#1A1A1A]">{d.pts ? `${d.pts} pt${d.pts === 1 ? '' : 's'}` : <span className="text-[#CCCCCC] font-normal">rest day</span>}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

/** Every adjustment in the round, newest first, with who made it and why. */
function AdjustmentsSection({ round, version, onOpen, onChanged }) {
    const toast = useToast();
    const { user } = useAuth();
    const [list, setList] = useState(null);
    const [err, setErr] = useState(null);
    const [showRemoved, setShowRemoved] = useState(false);

    const load = useCallback(async () => {
        const { data, error } = await supabase.rpc('admin_series_adjustments', { p_slug: round.slug });
        if (error) { setErr(error); setList([]); return; }
        setErr(null);
        setList(data ?? []);
    }, [round.slug]);
    useEffect(() => { load(); }, [load, version]);

    const remove = async (a) => {
        const why = window.prompt(`Remove ${signed(a.points)} on ${fmtDay(a.day)} (“${a.reason}”) from ${a.name}? Their points go back.\n\nWhy? (optional)`);
        if (why === null) return;
        const { data: r, error } = await supabase.rpc('admin_series_remove_adjustment', { p_id: a.id, p_reason: why.trim() || null });
        if (error) { toast.error(sentence(rpcError(error))); return; }
        await logAction(user.id, 'series_adjust_removed', a.pacer ? 'series_pacer' : 'user', a.user_id, {
            round: round.slug, adjustment: a.id, points: a.points, day: a.day, reason: a.reason, why: why.trim() || null,
            now: { points: r.points, rank: r.rank, real_rank: r.real_rank },
        });
        toast.success(`Removed: ${a.name} is ${r.rank ? `${ordinal(r.rank)} on the board` : 'off the board'}, ${fmtN(r.points)} pts`);
        if (r.results_drawn) toast.info('Results are drawn but not confirmed: settle again on Results so they pick this up.');
        onChanged?.();
    };

    const live = (list ?? []).filter(a => !a.removed_at);
    const shown = showRemoved ? (list ?? []) : live;
    const removedN = (list ?? []).length - live.length;
    return (
        <Section title="Adjustments" blurb="Points an admin added or took away by hand in this round, newest first, members and pacers. A member’s count everywhere Series points do, except the wallet; a pacer’s only move them on the board, always under the real 3rd. Removed ones stay on the record."
            right={removedN > 0 && <button className={btnQuiet} onClick={() => setShowRemoved(v => !v)}>{showRemoved ? <EyeOff size={13} /> : <Eye size={13} />} {showRemoved ? 'Hide' : 'Show'} removed ({removedN})</button>}>
            {err ? (
                <div className={`${card} px-6 py-5 text-[12.5px] text-[#BE123C]`}>
                    {adjNotApplied(err) ? 'Adjustments aren’t switched on in this database yet: the series_adjustments migration (20261129120000) hasn’t been applied.' : `Couldn’t load the adjustments: ${err.message}`}
                </div>
            ) : !list ? <Loading /> : shown.length === 0 ? (
                <div className={`${card} px-6 py-5 text-[12.5px] text-[#999999]`}>None. Use Adjust on a member’s row above.</div>
            ) : (
                <div className={`${card} divide-y divide-[#F0F0EC]`}>
                    {shown.map(a => (
                        <div key={a.id} className={`flex items-center gap-5 px-6 py-3.5 ${a.removed_at ? 'opacity-50' : ''}`}>
                            <span className={`w-14 shrink-0 text-right tabular-nums font-semibold text-[14px] ${a.points > 0 ? 'text-[#047857]' : 'text-[#BE123C]'} ${a.removed_at ? 'line-through' : ''}`}>{signed(a.points)}</span>
                            <div className="flex-1 min-w-0">
                                <div className="text-[13px] text-[#1A1A1A]">
                                    <button className="font-semibold hover:underline" onClick={() => onOpen(a)}>{a.name}</button>
                                    {a.pacer && <span className="ml-2"><Pill color="#9CA3AF"><Bot size={10} /> Pacer</Pill></span>}
                                    {a.member_id && <span className="ml-2 text-[10.5px] font-mono text-[#AAAAAA]">{a.member_id}</span>}
                                    <span className="ml-2 text-[#555555]">{a.reason}</span>
                                </div>
                                <div className="text-[11.5px] text-[#999999]">
                                    {fmtDay(a.day)}{a.activity ? ` · ${ACT_LABEL[a.activity] ?? a.activity}` : ''}{a.points > 0 && a.counts_day ? ' · Draw day' : ''} · {a.by ?? 'admin'}, {fmtWhen(a.created_at)}
                                    {a.removed_at && <> · removed by {a.removed_by ?? 'admin'}, {fmtWhen(a.removed_at)}{a.removed_reason ? ` (${a.removed_reason})` : ''}</>}
                                </div>
                            </div>
                            {!a.removed_at && <button className={btnQuiet} onClick={() => remove(a)}><Undo2 size={13} /> Remove</button>}
                        </div>
                    ))}
                </div>
            )}
        </Section>
    );
}

// ── Cities ───────────────────────────────────────────────────────────────────

function CitiesTab({ round }) {
    const toast = useToast();
    const { user } = useAuth();
    const [data, setData] = useState(null);
    const [gyms, setGyms] = useState(null);
    const [gymCount, setGymCount] = useState({ shown: 0, missing: 0 });
    const [gq, setGq] = useState('');
    const [search, setSearch] = useState('');
    const [missingOnly, setMissingOnly] = useState(false);
    const [edits, setEdits] = useState({});

    const load = useCallback(async () => {
        const c = await supabase.rpc('admin_series_cities', { p_slug: round.slug });
        if (c.error) toast.error(c.error.message);
        setData(c.data ?? null);
    }, [round.slug, toast]);
    useEffect(() => { load(); }, [load]);

    // There are thousands of gyms, so the search runs on the server: 200 at a time.
    const loadGyms = useCallback(async () => {
        let req = supabase.from('partners').select('id, name, address, city, active', { count: 'exact' }).eq('category', 'gym');
        const s = search.replace(/[%,()]/g, ' ').trim();
        if (s) req = req.or(`name.ilike.%${s}%,city.ilike.%${s}%,address.ilike.%${s}%`);
        if (missingOnly) req = req.is('city', null);
        const [g, m] = await Promise.all([
            req.order('name').limit(200),
            supabase.from('partners').select('id', { count: 'exact', head: true }).eq('category', 'gym').is('city', null),
        ]);
        if (g.error) toast.error(g.error.message);
        setGyms(g.data ?? []);
        setGymCount({ shown: g.count ?? 0, missing: m.count ?? 0 });
        setEdits({});
    }, [search, missingOnly, toast]);
    useEffect(() => { loadGyms(); }, [loadGyms]);
    const shownGyms = gyms ?? [];

    const saveGym = async (g) => {
        const city = (edits[g.id] ?? '').trim() || null;
        const { error } = await supabase.from('partners').update({ city }).eq('id', g.id);
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, 'partner_city_update', 'partner', g.id, { old: g.city, new: city });
        toast.success(`${g.name}: ${city ?? 'no city'}`);
        setGyms(gs => gs.map(x => (x.id === g.id ? { ...x, city } : x)));
        setGymCount(c => ({ ...c, missing: c.missing + (g.city && !city ? 1 : !g.city && city ? -1 : 0) }));
        setEdits(e => { const n = { ...e }; delete n[g.id]; return n; });
    };

    if (!data || !gyms) return <Loading />;
    const ranked = data.cities.filter(c => c.ranked).length;
    return (
        <>
            <Section title="My city" blurb={`A city ranks once it has ${data.min_members} real members; the game opens when ${data.min_cities} cities rank. Members shown in the app include pacers; the average (and the Top city prize) is real members only.`}
                right={<Pill color={data.open ? '#10B981' : '#F97316'}>{data.open ? 'Open' : `Shut · ${ranked} of ${data.min_cities} cities ranked`}</Pill>}>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
                    <Stat label="Leading city" value={data.top ?? '—'} sub="by real members’ average" />
                    <Stat label="Cities ranked" value={`${ranked} / ${data.min_cities}`} sub="needed to open the game" />
                    <Stat label="Members without a city" value={fmtN(data.no_city)} sub="no gym and haven’t picked" tone={data.no_city ? '#F97316' : undefined} />
                    <Stat label="Cities with anyone" value={fmtN(data.cities.length)} />
                </div>
                {data.cities.length === 0 ? <Empty icon={MapPin} text="No cities yet" /> : (
                    <div className={`${card} overflow-hidden`}>
                        <table className="w-full text-[13px]">
                            <thead><tr className="text-[9.5px] font-black uppercase tracking-[0.22em] text-[#999999] border-b border-[#F0F0EC]">
                                <th className="text-left px-6 py-3">City</th><th className="text-right px-3 py-3">Real members</th><th className="text-right px-3 py-3">Moving</th>
                                <th className="text-right px-3 py-3">Pacers</th><th className="text-right px-3 py-3">Avg (real)</th><th className="text-right px-3 py-3">Gyms</th><th className="text-right px-6 py-3">Status</th>
                            </tr></thead>
                            <tbody className="divide-y divide-[#F4F4F1]">
                                {data.cities.map(c => (
                                    <tr key={c.city} className="hover:bg-[#FAFAF8]">
                                        <td className="px-6 py-3 font-medium">{c.city}{c.city === data.top && <Crown size={12} className="inline ml-2 text-[#B8A800]" />}</td>
                                        <td className="px-3 py-3 text-right tabular-nums font-semibold">{fmtN(c.members)}</td>
                                        <td className="px-3 py-3 text-right tabular-nums">{fmtN(c.moving)}</td>
                                        <td className="px-3 py-3 text-right tabular-nums text-[#AAAAAA]">{fmtN(c.pacers)}</td>
                                        <td className="px-3 py-3 text-right tabular-nums">{fmtN(c.avg)}</td>
                                        <td className="px-3 py-3 text-right tabular-nums">{fmtN(c.gyms)}</td>
                                        <td className="px-6 py-3 text-right">{c.ranked ? <Pill color="#10B981">Ranked</Pill> : <Pill color="#9CA3AF">{c.members}/{data.min_members}</Pill>}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Section>

            <Section title="Gym cities" blurb="A member’s city comes from their gym. It’s read from the gym’s address (London postcodes and Greater London towns count as London); correct it here. A member’s own city is set on the Board tab.">
                <div className="flex items-center gap-3 mb-4">
                    <form className="relative flex-1 max-w-md" onSubmit={e => { e.preventDefault(); setSearch(gq.trim()); }}>
                        <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#AAAAAA]" />
                        <input className={`${input} w-full pl-11 h-11 bg-white`} value={gq} onChange={e => setGq(e.target.value)} placeholder="Gym, city or address, then Enter" />
                    </form>
                    <button className={missingOnly ? btnGold : btnQuiet} onClick={() => setMissingOnly(v => !v)}><AlertTriangle size={13} /> No city ({fmtN(gymCount.missing)})</button>
                    <span className="text-[10px] uppercase tracking-[0.3em] text-[#999999] font-black ml-auto">{fmtN(gymCount.shown)} gyms</span>
                </div>
                <div className={`${card} divide-y divide-[#F4F4F1] max-h-[560px] overflow-y-auto`}>
                    {shownGyms.map(g => {
                        const v = edits[g.id] ?? g.city ?? '';
                        const dirty = edits[g.id] !== undefined && (edits[g.id].trim() || null) !== (g.city ?? null);
                        return (
                            <div key={g.id} className="flex items-center gap-4 px-6 py-3">
                                <div className="flex-1 min-w-0">
                                    <div className="text-[13.5px] font-semibold text-[#1A1A1A] truncate">{g.name}{!g.active && <span className="ml-2 text-[9px] font-black tracking-[0.15em] text-[#AAAAAA]">INACTIVE</span>}</div>
                                    <div className="text-[11.5px] text-[#999999] truncate">{g.address || 'No address'}</div>
                                </div>
                                <input className={`${input} w-44 ${g.city ? '' : 'border-[#F97316]/40'}`} value={v} placeholder="City" onChange={e => setEdits(ed => ({ ...ed, [g.id]: e.target.value }))}
                                    onKeyDown={e => { if (e.key === 'Enter' && dirty) saveGym(g); }} />
                                <button className={btnGold} onClick={() => saveGym(g)} disabled={!dirty}><Save size={13} /></button>
                            </div>
                        );
                    })}
                    {gymCount.shown > shownGyms.length && <div className="px-6 py-3 text-[11.5px] text-[#999999]">Showing {shownGyms.length} of {fmtN(gymCount.shown)}: search to narrow it down.</div>}
                </div>
            </Section>
        </>
    );
}

// ── Pacers ───────────────────────────────────────────────────────────────────

const KINDS = ['heavy', 'committed', 'regular', 'light', 'dormant'];

function PacersTab({ round }) {
    const toast = useToast();
    const { user } = useAuth();
    const [sum, setSum] = useState(null);
    const [list, setList] = useState(null);
    const [q, setQ] = useState('');
    const [offOnly, setOffOnly] = useState(false);

    const load = useCallback(async () => {
        const [s, l] = await Promise.all([
            supabase.rpc('admin_series_pacers', { p_slug: round.slug }),
            supabase.from('series_pacers').select('id, name, country_code, city, kind, habit, active_share, retire_order, disabled').order('retire_order', { ascending: false }).limit(2000),
        ]);
        if (s.error) toast.error(s.error.message);
        setSum(s.data ?? null);
        setList(l.data ?? []);
    }, [round.slug, toast]);
    useEffect(() => { load(); }, [load]);

    const toggle = async (p) => {
        const { error } = await supabase.from('series_pacers').update({ disabled: !p.disabled }).eq('id', p.id);
        if (error) { toast.error(error.message); return; }
        await logAction(user.id, p.disabled ? 'series_pacer_enable' : 'series_pacer_disable', 'series_pacer', p.id, { name: p.name });
        toast.success(p.disabled ? `${p.name} is back in the pool` : `${p.name} is off the board; the next pacer takes the seat`);
        setList(ls => ls.map(x => (x.id === p.id ? { ...x, disabled: !p.disabled } : x)));
        const s = await supabase.rpc('admin_series_pacers', { p_slug: round.slug });
        setSum(s.data ?? null);
    };

    const shown = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (list ?? []).filter(p => (!offOnly || p.disabled) && (!s || p.name.toLowerCase().includes(s) || (p.city ?? '').toLowerCase().includes(s)));
    }, [list, q, offOnly]);

    if (!sum || !list) return <Loading />;
    const safe = sum.top_pacer == null || sum.real_first == null || sum.top_pacer < sum.real_first || sum.top_pacer === 0;
    return (
        <>
            <Section title="Seats" blurb={`The board opens 1–4% under ${fmtN(sum.target)} and grows about ${sum.growth} a day, through the day, so the count never sits on a round number. Every real member takes a seat, so each one who joins retires a pacer (the slowest first). Change the size on Seasons (edit a round).`}>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
                    <Stat label={`Seats on day ${sum.day}`} value={fmtN(sum.seats)} sub={`board of ${fmtN(sum.size)} − ${fmtN(sum.members)} members`} />
                    <Stat label="Seated now" value={fmtN(sum.seated)} sub={sum.seated < sum.seats ? 'fewer than seats: name clashes with members are skipped' : 'every seat filled'} />
                    <Stat label="Highest pacer" value={fmtN(sum.top_pacer)} sub={`real #1 on ${fmtN(sum.real_first)} · #3 on ${fmtN(sum.real_third)} · ceiling ${fmtN(sum.pacer_ceiling)}`} tone={safe ? '#10B981' : '#E11D48'} />
                    <Stat label="Pool" value={fmtN(sum.pool)} sub={`${fmtN(sum.disabled)} switched off · ${fmtN(sum.planned_days)} planned sessions`} />
                </div>
                <div className={`${card} px-6 py-4 flex items-center gap-6 flex-wrap text-[12.5px] text-[#666666]`}>
                    <span className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999]">Seated by pace</span>
                    {KINDS.map(k => <span key={k}><b className="text-[#1A1A1A]">{fmtN(sum.by_kind?.[k] ?? 0)}</b> {k}</span>)}
                </div>
            </Section>

            <Section title="Pacers" blurb="Switch one off if its name reads badly or matches someone real. The next pacer takes its seat. Fastest first.">
                <div className="flex items-center gap-3 mb-4">
                    <div className="relative flex-1 max-w-md">
                        <Search size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#AAAAAA]" />
                        <input className={`${input} w-full pl-11 h-11 bg-white`} value={q} onChange={e => setQ(e.target.value)} placeholder="Name or city" />
                    </div>
                    <button className={offOnly ? btnGold : btnQuiet} onClick={() => setOffOnly(v => !v)}><EyeOff size={13} /> Switched off</button>
                    <span className="text-[10px] uppercase tracking-[0.3em] text-[#999999] font-black ml-auto">{shown.length} pacers</span>
                </div>
                <div className={`${card} divide-y divide-[#F4F4F1] max-h-[560px] overflow-y-auto`}>
                    {shown.slice(0, 300).map(p => (
                        <div key={p.id} className={`flex items-center gap-4 px-6 py-3 ${p.disabled ? 'opacity-50' : ''}`}>
                            <span className="w-6 text-center">{flag(p.country_code)}</span>
                            <div className="flex-1 min-w-0">
                                <div className="text-[13.5px] font-semibold text-[#1A1A1A]">{p.name}</div>
                                <div className="text-[11.5px] text-[#999999]">{p.city ?? 'no city'} · {p.kind} · {p.habit} · moves {Math.round(p.active_share * 100)}% of days</div>
                            </div>
                            <button className={p.disabled ? btnQuiet : btnDanger} onClick={() => toggle(p)}>
                                {p.disabled ? <><Eye size={13} /> Switch on</> : <><EyeOff size={13} /> Switch off</>}
                            </button>
                        </div>
                    ))}
                    {shown.length > 300 && <div className="px-6 py-3 text-[11.5px] text-[#999999]">Showing 300 of {shown.length}: search to narrow it down.</div>}
                </div>
            </Section>
        </>
    );
}

// ── Results ──────────────────────────────────────────────────────────────────

const KIND_LABEL = { place: PLACE_NAMES.join(' · '), draw: 'Every Move Counts', city: 'Top city', ...Object.fromEntries(NAMED_KINDS.map(k => [k.kind, k.title])) };
const scoreOf = (r) => NAMED_KINDS.find(k => k.kind === r.kind)?.unit(r.score ?? 0);
const STATUS_COLOR = { provisional: '#F97316', confirmed: '#10B981', void: '#9CA3AF' };

function ResultsTab({ round, onChanged }) {
    const toast = useToast();
    const { user } = useAuth();
    const [preview, setPreview] = useState(null);
    const [results, setResults] = useState(null);
    const [ask, setAsk] = useState(null); // { kind: 'settle' | 'redraw' | 'confirm' | 'announce' | 'hide', row? }
    const st = roundState(round);

    const load = useCallback(async () => {
        const [p, r] = await Promise.all([
            supabase.rpc('admin_series_settle', { p_slug: round.slug, p_preview: true }),
            supabase.from('series_results').select('*, profiles(display_name, username, referral_code), series_prizes(name, sponsor)').eq('round_id', round.id).order('kind').order('place').order('created_at'),
        ]);
        if (p.error) toast.error(p.error.message);
        setPreview(p.data ?? null);
        setResults(r.data ?? []);
    }, [round.slug, round.id, toast]);
    useEffect(() => { load(); }, [load]);

    const live = (results ?? []).filter(r => r.status !== 'void');
    const provisional = live.filter(r => r.status === 'provisional').length;
    const announced = live.some(r => r.announced_at);
    const nameOf = (r) => r.profiles?.display_name || r.profiles?.username || r.user_id;

    const run = async (fn, args, action, msg, meta = {}) => {
        const { data, error } = await supabase.rpc(fn, args);
        if (error) { toast.error(rpcError(error)); return false; }
        await logAction(user.id, action, 'series_round', round.id, { round: round.slug, ...meta, result: data });
        toast.success(typeof msg === 'function' ? msg(data) : msg);
        setAsk(null);
        load();
        onChanged?.();
        return true;
    };

    if (!preview || !results) return <Loading />;
    return (
        <>
            <Section title="Who’s winning" blurb={st.key === 'ended' ? 'The round is over. Settle it to draw The Draw and the top city, then check, confirm and announce.' : 'A live preview from the board. Settling waits for the round to end (or force it to test).'}
                right={<button className={btnQuiet} onClick={load}><RefreshCw size={13} /> Refresh</button>}>
                <div className="grid md:grid-cols-3 gap-4">
                    <div className={`${card} p-6`}>
                        <div className="text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999] mb-3">Places · by points</div>
                        {preview.places.length === 0 ? <p className="text-[12.5px] text-[#999999]">Nobody has points yet.</p> : preview.places.map(p => (
                            <div key={p.user_id} className="flex items-center gap-3 py-1.5">
                                <span className="w-9 text-[11px] font-black text-[#B8A800]">{ordinal(p.place)}</span>
                                <span className="flex-1 text-[13.5px] font-medium truncate">{p.name}</span>
                                <span className="tabular-nums text-[13px]">{fmtN(p.points)}</span>
                                {p.tied && <span title="Level on points with the next place: decide it before confirming"><AlertTriangle size={13} className="text-[#F97316]" /></span>}
                            </div>
                        ))}
                    </div>
                    <Stat label="Every Move Counts" value={fmtN(preview.draw.eligible)} sub={`in it (logged ${preview.draw.days_needed}+ days, no other prize) · ${preview.draw.winners} to draw`} />
                    <Stat label="Top city" value={preview.city.name ?? '—'} sub={preview.city.name ? `${fmtN(preview.city.eligible)} members with points · ${preview.city.winners} to draw` : preview.city.winners ? 'no city has enough real members' : 'no city prize set'} />
                </div>
                {(preview.prizes ?? []).length > 0 && (
                    <div className={`${card} p-6 mt-4`}>
                        <div className="text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999] mb-3">The named prizes · one each, in order</div>
                        {preview.prizes.map(p => (
                            <div key={p.kind} className="flex items-center gap-3 py-1.5">
                                <span className="w-32 text-[11px] font-black uppercase tracking-[0.12em] text-[#B8A800]">{KIND_LABEL[p.kind]}</span>
                                <span className="flex-1 text-[13.5px] font-medium truncate">{p.name}</span>
                                <span className="tabular-nums text-[13px]">{scoreOf(p)}</span>
                                {p.tied && <span title="Level with the next in line: decide it before confirming"><AlertTriangle size={13} className="text-[#F97316]" /></span>}
                            </div>
                        ))}
                    </div>
                )}
            </Section>

            <AutoSettle round={round} announced={announced} provisional={provisional} stamp={`${live.length}:${provisional}:${announced}`} onSaved={onChanged} />

            <Section title="Results"
                right={<div className="flex items-center gap-2">
                    <button className={btnQuiet} onClick={() => setAsk({ kind: 'settle' })} disabled={live.some(r => r.status === 'confirmed')}
                        title={live.some(r => r.status === 'confirmed') ? 'Confirmed results: redraw them one at a time' : undefined}>
                        <Shuffle size={13} /> {provisional ? 'Settle again' : 'Settle and draw'}
                    </button>
                    <button className={btnQuiet} onClick={() => setAsk({ kind: 'confirm' })} disabled={!provisional}><ShieldCheck size={13} /> Confirm all</button>
                    {announced
                        ? <button className={btnDanger} onClick={() => setAsk({ kind: 'hide' })}><EyeOff size={13} /> Hide from the app</button>
                        : <button className={btnGold} onClick={() => setAsk({ kind: 'announce' })} disabled={!live.length || !!provisional}><Megaphone size={13} /> Announce</button>}
                </div>}
                blurb="Members only, one prize each. Redraw a result that can’t stand (say why, it’s on the record): a place moves everyone below up one; a named prize goes to the next in line; a draw or city win is drawn again. Announcing shows the winners in the app.">
                {results.length === 0 ? <Empty icon={Medal} text="Not settled yet" /> : (
                    <div className="space-y-6">
                        {['place', ...NAMED_KINDS.map(k => k.kind), 'city', 'draw'].map(kind => {
                            // Live results in place order, anything voided underneath.
                            const rows = results.filter(r => r.kind === kind)
                                .sort((a, b) => (a.status === 'void') - (b.status === 'void') || a.place - b.place);
                            if (!rows.length) return null;
                            return (
                                <div key={kind} className={`${card} overflow-hidden`}>
                                    <div className="px-6 py-3 border-b border-[#F0F0EC] text-[9.5px] font-black uppercase tracking-[0.28em] text-[#999999]">{KIND_LABEL[kind]}</div>
                                    <div className="divide-y divide-[#F4F4F1]">
                                        {rows.map(r => (
                                            <div key={r.id} className={`flex items-center gap-4 px-6 py-3 ${r.status === 'void' ? 'opacity-45' : ''}`}>
                                                <span className="w-10 text-[11px] font-black text-[#B8A800]">{kind === 'place' ? ordinal(r.place) : `#${r.place}`}</span>
                                                <div className="flex-1 min-w-0">
                                                    <Link to={`/admin/users/${r.user_id}`} className={`text-[13.5px] font-semibold text-[#1A1A1A] hover:underline ${r.status === 'void' ? 'line-through' : ''}`}>{nameOf(r)}</Link>
                                                    <span className="ml-2 text-[10.5px] font-mono text-[#AAAAAA]">{r.profiles?.referral_code}</span>
                                                    <div className="text-[11.5px] text-[#999999]">
                                                        {fmtN(r.points)} pts{scoreOf(r) ? ` · ${scoreOf(r)}` : ''}{r.city ? ` · ${r.city}` : ''} · {r.series_prizes?.name ?? 'no prize set'}
                                                        {r.void_reason ? ` · void: ${r.void_reason}` : ''}
                                                        {r.announced_at ? ` · announced ${fmtWhen(r.announced_at)}` : ''}
                                                    </div>
                                                </div>
                                                <Pill color={STATUS_COLOR[r.status]}>{r.status}</Pill>
                                                {r.status !== 'void' && <button className={btnQuiet} onClick={() => setAsk({ kind: 'redraw', row: r })}><Shuffle size={13} /> Redraw</button>}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </Section>

            <Confirm open={ask?.kind === 'settle'} title={st.key === 'ended' ? 'Settle the round?' : 'Settle a round that’s still running?'}
                body={st.key === 'ended'
                    ? 'Places go by points, then each named prize in order, one prize each; Every Move Counts and the top city are drawn from whoever’s left. Anything not yet confirmed is replaced.'
                    : 'It’s still running, so this is a test: the places and draws will change by the end. Anything not yet confirmed is replaced.'}
                confirmLabel={st.key === 'ended' ? 'Settle and draw' : 'Settle anyway'}
                onCancel={() => setAsk(null)}
                onConfirm={() => run('admin_series_settle', { p_slug: round.slug, p_preview: false, p_force: st.key !== 'ended' }, 'series_settle',
                    (d) => `${d?.results ?? 0} results drawn: check them, then confirm`)} />
            <Confirm open={ask?.kind === 'redraw'} danger title={`Redraw ${ask?.row ? nameOf(ask.row) : ''}?`}
                body={ask?.row?.kind === 'place' ? 'Everyone below moves up one place and the next member down who holds no prize comes in last.'
                    : ask?.row && KIND_LABEL[ask.row.kind] && !['draw', 'city'].includes(ask.row.kind) ? 'Their prize is void and goes to the next in line who holds no prize.'
                        : 'Their win is void and someone else from the same pool who holds no prize is drawn.'}
                reasonLabel="Why" confirmLabel="Redraw" onCancel={() => setAsk(null)}
                onConfirm={(reason) => run('admin_series_redraw', { p_result: ask.row.id, p_reason: reason }, 'series_redraw',
                    (d) => (d?.replaced ? `${d.name} comes in` : 'Voided: nobody left to draw'), { voided: ask.row.user_id, reason })} />
            <Confirm open={ask?.kind === 'confirm'} title="Confirm these results?" body="Confirmed results can’t be wiped by settling again: only redrawn one at a time."
                confirmLabel="Confirm" onCancel={() => setAsk(null)}
                onConfirm={() => run('admin_series_confirm', { p_slug: round.slug }, 'series_confirm', (n) => `${n} confirmed`)} />
            <Confirm open={ask?.kind === 'announce'} title="Announce the winners?" body="They show in the app when the round is over. Winners of a prize that goes in the post are asked for their address in the app (and by push, if Prize address is on): follow them on Delivery. Send a Broadcast too if you want everyone told."
                confirmLabel="Announce" onCancel={() => setAsk(null)}
                onConfirm={() => run('admin_series_announce', { p_slug: round.slug, p_on: true }, 'series_announce', 'Announced: the winners are in the app')} />
            <Confirm open={ask?.kind === 'hide'} danger title="Hide the winners from the app?" confirmLabel="Hide" onCancel={() => setAsk(null)}
                onConfirm={() => run('admin_series_announce', { p_slug: round.slug, p_on: false }, 'series_unannounce', 'Hidden from the app')} />
        </>
    );
}

// ── Settle automatically ─────────────────────────────────────────────────────
// 20261130190000_series_auto_settle.sql. Pick a time and the round settles,
// confirms and announces itself then (cron every minute), as the admin who
// picked it, through the same three functions as the buttons on this tab.

const AUTO_STATUS = {
    scheduled: { label: 'Set', color: '#3B82F6' },
    done: { label: 'Done', color: '#10B981' },
    held: { label: 'Waiting for you', color: '#F97316' },
    skipped: { label: 'Skipped', color: '#9CA3AF' },
    failed: { label: 'Failed', color: '#E11D48' },
};

/** 09:00 London on the morning the round ends; the next hour if that's gone. */
function suggestedAutoAt(round) {
    const nine = `${londonDay(round.ends_at)}T09:00`;
    const now = londonInput(new Date().toISOString());
    if (nine > now) return nine;
    const next = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000).toISOString();
    return londonInput(next);
}

function AutoSettle({ round, announced, provisional, stamp, onSaved }) {
    const toast = useToast();
    const { user } = useAuth();
    const [row, setRow] = useState(undefined); // undefined = loading, null = not set
    const [missing, setMissing] = useState(false);
    const [by, setBy] = useState(null);
    const [edit, setEdit] = useState(false);
    const [at, setAt] = useState(() => suggestedAutoAt(round));
    const [ask, setAsk] = useState(null); // 'set' | 'clear'

    const load = useCallback(async () => {
        const { data, error } = await supabase.from('series_auto_settle').select('*').eq('round_id', round.id).maybeSingle();
        if (error) { setMissing(true); setRow(null); return; }
        setMissing(false);
        setRow(data ?? null);
        if (!data?.set_by) { setBy(null); return; }
        if (data.set_by === user?.id) { setBy('you'); return; }
        const { data: p } = await supabase.from('profiles').select('display_name, username').eq('id', data.set_by).maybeSingle();
        setBy(p?.display_name || p?.username || 'an admin');
    }, [round.id, user?.id]);
    useEffect(() => { load(); }, [load, stamp]);

    const save = async (value) => {
        const { data, error } = await supabase.rpc('admin_series_auto_settle', { p_slug: round.slug, p_at: value ? londonValue(value) : null });
        if (error) { toast.error(rpcError(error)); return; }
        await logAction(user.id, value ? 'series_auto_settle_set' : 'series_auto_settle_clear', 'series_round', round.id,
            { round: round.slug, run_at: data?.run_at ?? null });
        toast.success(value ? `Settles itself at ${fmtWhen(data.run_at)}` : 'Auto settle cleared');
        setAsk(null);
        setEdit(false);
        load();
        onSaved?.();
    };

    if (row === undefined) return null;
    const scheduled = row?.status === 'scheduled';
    const ran = row && !scheduled;
    const canPick = !announced && !missing;
    // Results drawn by hand: confirm them first, then a time only announces them.
    const waiting = canPick && !scheduled && provisional > 0;
    const showForm = canPick && !waiting && (edit || !scheduled);
    const minAt = [londonInput(new Date().toISOString()), londonInput(round.ends_at)].sort().pop();
    const tooEarly = !at || at < minAt;
    const status = row ? AUTO_STATUS[row.status] : null;
    const atLabel = at ? `${fmtDay(at)} at ${at.slice(11, 16)}` : '';

    return (
        <Section title="Settle automatically"
            blurb="Pick a time and the round settles, confirms and announces itself then, as you, the same way the buttons below do. It stops and waits for you if a place or a prize is tied, or if the results were drawn by hand and aren’t confirmed yet. Confirm by hand first and it only announces at the time.">
            <div className={`${card} p-6 flex flex-wrap items-center justify-between gap-5`}>
                <div className="min-w-0 flex-1">
                    {missing ? (
                        <p className="text-[12.5px] text-[#999999]">Needs the auto settle migration (20261130190000) on the database.</p>
                    ) : scheduled ? (
                        <>
                            <div className="flex items-center gap-2.5 mb-1.5"><Pill color={status.color}>{status.label}</Pill></div>
                            <div className="text-2xl font-light tracking-tight text-[#1A1A1A]">Settles itself at {fmtWhen(row.run_at)}</div>
                            <div className="text-[11.5px] text-[#888888] mt-1">London time · set by {by ?? 'an admin'} on {fmtWhen(row.set_at)}</div>
                        </>
                    ) : ran ? (
                        <>
                            <div className="flex items-center gap-2.5 mb-1.5"><Pill color={status.color}>{status.label}</Pill></div>
                            <div className="text-[13.5px] text-[#1A1A1A]">Ran at {fmtWhen(row.ran_at)}: {row.note}</div>
                            <div className="text-[11.5px] text-[#888888] mt-1">Set by {by ?? 'an admin'} for {fmtWhen(row.run_at)}</div>
                        </>
                    ) : announced ? (
                        <p className="text-[12.5px] text-[#999999]">The winners are announced.</p>
                    ) : waiting ? (
                        <p className="text-[12.5px] text-[#999999]">The results below are drawn but not confirmed. Confirm them, then pick a time to announce them.</p>
                    ) : (
                        <p className="text-[12.5px] text-[#999999]">Not set. Settle by hand below, or pick a time.</p>
                    )}
                    {ran && waiting && <p className="text-[11.5px] text-[#888888] mt-2">Confirm the results below, then pick a time to announce them.</p>}
                </div>
                {showForm ? (
                    <div className="flex items-end gap-2">
                        <Field label="Time (London)">
                            <input type="datetime-local" className={input} value={at} min={minAt} onChange={e => setAt(e.target.value)} />
                        </Field>
                        <button className={btnGold} disabled={tooEarly} title={tooEarly ? 'Pick a time after the round ends and from now on' : undefined}
                            onClick={() => setAsk('set')}><Timer size={13} /> {scheduled ? 'Change' : 'Set time'}</button>
                        {edit && <button className={btnQuiet} onClick={() => setEdit(false)}>Keep it</button>}
                    </div>
                ) : scheduled && canPick ? (
                    <div className="flex items-center gap-2">
                        <button className={btnQuiet} onClick={() => { setAt(londonInput(row.run_at)); setEdit(true); }}><CalendarDays size={13} /> Change time</button>
                        <button className={btnDanger} onClick={() => setAsk('clear')}><X size={13} /> Clear</button>
                    </div>
                ) : null}
            </div>
            <Confirm open={ask === 'set'} title={`Settle ${round.name} on ${atLabel}?`}
                body={`On ${atLabel} (London) the round settles, confirms and announces itself, as you: the winners show in the app and anyone whose prize goes in the post is asked for their address. If a place or a prize is tied it stops after drawing and waits for you.`}
                confirmLabel="Set time" onCancel={() => setAsk(null)} onConfirm={() => save(at)} />
            <Confirm open={ask === 'clear'} danger title="Clear the time?" body="Nothing settles on its own. Settle, confirm and announce by hand below."
                confirmLabel="Clear" onCancel={() => setAsk(null)} onConfirm={() => save(null)} />
        </Section>
    );
}

// ── Delivery ─────────────────────────────────────────────────────────────────
// 20261130170000_series_prize_delivery.sql. Every prize won this round that
// goes in the post: confirmed + announced results, and claimed bounties, whose
// prize is set to "Goes in the post". Winners add their address in the app
// (Series → Your prize, or the series_prize push); type one in here if they
// sent it another way. Addresses are wiped 90 days after posting.

const DELIVERY_STATUS = {
    owed: { label: 'Waiting for address', color: '#F97316' },
    address_in: { label: 'Ready to post', color: '#3B82F6' },
    posted: { label: 'Posted', color: '#10B981' },
    delivered: { label: 'Delivered', color: '#059669' },
    not_needed: { label: 'Not posted', color: '#9CA3AF' },
};
const DELIVERY_ERROR_TEXT = {
    missing_name: 'Add the full name for the parcel.',
    missing_line1: 'Add the first line of the address.',
    long_line2: 'Keep address line 2 under 100 characters.',
    missing_city: 'Add the town or city.',
    bad_postcode: 'That isn’t a UK postcode.',
    bad_phone: 'That isn’t a phone number.',
    no_address: 'Add an address first.',
    no_such_win: 'That win no longer stands. Refresh.',
    bad_status: 'Unknown status.',
};
const deliveryError = (e) => DELIVERY_ERROR_TEXT[(e?.message ?? '').trim()] ?? sentence(rpcError(e));
const BLANK_ADDR = { name: '', line1: '', line2: '', city: '', postcode: '', phone: '' };
const addrLines = (a) => (a ? [a.name, a.line1, a.line2, a.city, a.postcode, 'United Kingdom'].filter(Boolean) : []);
const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const winLabel = (r) => (r.prize_kind === 'bounty' ? 'Bounty'
    : r.prize_kind === 'place' ? `${ordinal(r.place)} · ${PLACE_NAMES[r.place - 1] ?? 'place'}`
        : r.prize_kind === 'draw' ? `Every Move Counts #${r.place}`
            : KIND_LABEL[r.prize_kind] ?? r.prize_kind);

function DeliveryTab({ round }) {
    const toast = useToast();
    const { user } = useAuth();
    const [rows, setRows] = useState(null);
    const [loadError, setLoadError] = useState(null);
    const [edit, setEdit] = useState(null);      // { row, addr }
    const [posting, setPosting] = useState(null); // { row, carrier, tracking, note }
    const [ask, setAsk] = useState(null);         // { kind: 'not_needed' | 'delivered' | 'open', row }

    const load = useCallback(async () => {
        const { data, error } = await supabase.rpc('admin_series_deliveries', { p_slug: round.slug });
        setLoadError(error ?? null);
        setRows(error ? [] : (data ?? []));
    }, [round.slug]);
    useEffect(() => { load(); }, [load]);
    const notApplied = loadError && /admin_series_deliveries|could not find the function|PGRST202/i.test(`${loadError.code ?? ''} ${loadError.message ?? ''}`);

    const live = (rows ?? []).filter(r => !r.withdrawn);
    const count = (st) => live.filter(r => r.status === st).length;
    const ready = live.filter(r => r.status === 'address_in');

    const saveAddress = async () => {
        const { row, addr } = edit;
        const { error } = await supabase.rpc('admin_series_delivery_address', {
            p_kind: row.kind, p_id: row.id, p_name: addr.name, p_line1: addr.line1, p_line2: addr.line2 || null,
            p_city: addr.city, p_postcode: addr.postcode, p_phone: addr.phone || null,
        });
        if (error) { toast.error(deliveryError(error)); return; }
        // The address itself never goes in the audit log.
        await logAction(user.id, 'series_delivery_address', 'user', row.user.id, { round: round.slug, kind: row.kind, win: row.id, prize: row.prize });
        toast.success(`Address saved for ${row.user.name}`);
        setEdit(null);
        load();
    };
    const mark = async (row, status, extra = {}) => {
        const { error } = await supabase.rpc('admin_series_delivery_mark', {
            p_kind: row.kind, p_id: row.id, p_status: status,
            p_carrier: extra.carrier ?? null, p_tracking: extra.tracking ?? null, p_note: extra.note ?? null,
        });
        if (error) { toast.error(deliveryError(error)); return false; }
        await logAction(user.id, `series_delivery_${status}`, 'user', row.user.id, {
            round: round.slug, kind: row.kind, win: row.id, prize: row.prize,
            ...(status === 'posted' ? { carrier: extra.carrier || null, tracking: extra.tracking || null } : {}),
        });
        toast.success({ posted: 'Marked posted', delivered: 'Marked delivered', not_needed: 'Marked as not posted', open: 'Reopened' }[status]);
        setAsk(null);
        setPosting(null);
        load();
        return true;
    };
    const copy = async (text, what) => {
        try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`); }
        catch { toast.error('Couldn’t copy: select and copy it instead'); }
    };
    const download = () => {
        const head = ['Prize', 'Won', 'Name on parcel', 'Address line 1', 'Address line 2', 'Town or city', 'Postcode', 'Country', 'Phone',
            'Member', 'POWR ID', 'Email', 'Status', 'Carrier', 'Tracking'];
        const body = live.filter(r => r.address).map(r => [r.prize, winLabel(r), r.address.name, r.address.line1, r.address.line2, r.address.city,
            r.address.postcode, 'United Kingdom', r.address.phone, r.user.name, r.user.referral_code, r.user.email,
            DELIVERY_STATUS[r.status]?.label ?? r.status, r.carrier, r.tracking]);
        const csv = [head, ...body].map(line => line.map(csvCell).join(',')).join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${round.slug}-deliveries.csv`;
        a.click();
        URL.revokeObjectURL(url);
        logAction(user.id, 'series_delivery_export', 'series_round', round.id, { round: round.slug, rows: body.length });
    };

    if (!rows) return <Loading />;
    return (
        <>
            {loadError && (
                <div className="mb-8 flex items-start gap-2.5 px-5 py-4 rounded-2xl border border-[#F43F5E]/30 bg-[#FFF1F2] text-[13px] text-[#BE123C]">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    <span>{notApplied
                        ? <>Prize delivery isn’t switched on in this database yet: the <b>series_prize_delivery</b> migration (20261130170000) hasn’t been applied.</>
                        : <>Couldn’t load the deliveries: {loadError.message}</>}</span>
                </div>
            )}
            <div className="grid md:grid-cols-4 gap-4 mb-10">
                <Stat label="Waiting for address" value={fmtN(count('owed'))} sub="asked in the app" tone={count('owed') ? '#F97316' : undefined} />
                <Stat label="Ready to post" value={fmtN(count('address_in'))} sub="address in" tone={count('address_in') ? '#3B82F6' : undefined} />
                <Stat label="Posted" value={fmtN(count('posted'))} sub="on its way" />
                <Stat label="Delivered" value={fmtN(count('delivered'))} sub={count('not_needed') ? `${fmtN(count('not_needed'))} not posted` : 'all done'} />
            </div>

            <Section title="Prizes to post"
                blurb="Every prize won this round that goes in the post: confirmed and announced results, and claimed bounties. Winners add their address in the app (Series → Your prize); the Prize address push asks them if it’s switched on. UK only. Addresses are deleted 90 days after a prize is posted. Set a prize that isn’t posted (a code, collected in person) to not posted on Prizes or Bounties before you announce."
                right={<div className="flex items-center gap-2">
                    <button className={btnQuiet} onClick={load}><RefreshCw size={13} /> Refresh</button>
                    <button className={btnQuiet} disabled={!ready.length}
                        onClick={() => copy(ready.map(r => addrLines(r.address).join('\n')).join('\n\n'), `${ready.length} address${ready.length === 1 ? '' : 'es'}`)}>
                        <Copy size={13} /> Copy ready
                    </button>
                    <button className={btnQuiet} disabled={!live.some(r => r.address)} onClick={download}><Download size={13} /> CSV</button>
                </div>}>
                {rows.length === 0 ? <Empty icon={Truck} text={notApplied ? 'Not switched on yet' : 'Nothing to post yet: results aren’t announced'} /> : (
                    <div className={`${card} divide-y divide-[#F4F4F1] overflow-hidden`}>
                        {rows.map(r => {
                            const st = DELIVERY_STATUS[r.status] ?? { label: r.status, color: '#9CA3AF' };
                            const editing = edit?.row.id === r.id;
                            const post = posting?.row.id === r.id;
                            return (
                                <div key={`${r.kind}-${r.id}`} className={`px-6 py-5 ${r.withdrawn ? 'opacity-55' : ''}`}>
                                    <div className="flex items-start gap-5">
                                        <div className="w-40 shrink-0">
                                            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-[#B8A800]">{winLabel(r)}</div>
                                            <div className="text-[13.5px] font-semibold text-[#1A1A1A] mt-1">{r.prize}</div>
                                            {r.sponsor && <div className="text-[11.5px] text-[#999999]">from {r.sponsor}</div>}
                                        </div>
                                        <div className="w-56 shrink-0 min-w-0">
                                            <Link to={`/admin/users/${r.user.id}`} className="text-[13.5px] font-semibold text-[#1A1A1A] hover:underline">{r.user.name}</Link>
                                            <span className="ml-2 text-[10.5px] font-mono text-[#AAAAAA]">{r.user.referral_code}</span>
                                            {r.user.email && <div className="text-[11.5px] truncate"><a className="text-[#555555] hover:underline" href={`mailto:${r.user.email}`}>{r.user.email}</a></div>}
                                            <div className="text-[11px] text-[#AAAAAA] mt-1">
                                                Won {fmtWhen(r.won_at)}{r.pushes ? ` · asked ${r.pushes}× (last ${fmtWhen(r.pushed_at)})` : ''}
                                            </div>
                                        </div>
                                        <div className="flex-1 min-w-0 text-[12.5px] leading-relaxed text-[#1A1A1A]">
                                            {r.address ? (
                                                <>
                                                    {addrLines(r.address).map((l, i) => <div key={i}>{l}</div>)}
                                                    {r.address.phone && <div className="text-[#888888]">{r.address.phone}</div>}
                                                    <div className="text-[11px] text-[#AAAAAA] mt-1">
                                                        {r.address_by_admin ? 'Typed in by an admin' : 'From the member'} · {fmtWhen(r.address_at)}
                                                    </div>
                                                </>
                                            ) : r.purged_at
                                                ? <span className="text-[#AAAAAA]">Address deleted {fmtWhen(r.purged_at)}</span>
                                                : <span className="text-[#AAAAAA]">No address yet</span>}
                                            {r.status === 'posted' || r.status === 'delivered' ? (
                                                <div className="mt-2 text-[12px] text-[#555555]">
                                                    {[r.carrier, r.tracking].filter(Boolean).join(' · ') || 'Posted'} · {fmtWhen(r.posted_at)}
                                                    {r.delivered_at ? ` · delivered ${fmtWhen(r.delivered_at)}` : ''}
                                                </div>
                                            ) : null}
                                            {r.note && <div className="mt-2 text-[11.5px] text-[#888888]">Note: {r.note}</div>}
                                        </div>
                                        <div className="flex flex-col items-end gap-2 shrink-0">
                                            {r.withdrawn ? <Pill color="#9CA3AF">Win withdrawn</Pill> : <Pill color={st.color}>{st.label}</Pill>}
                                            <div className="flex flex-wrap justify-end gap-2">
                                                {r.address && <button className={btnQuiet} onClick={() => copy(addrLines(r.address).join('\n'), 'Address')}><Copy size={13} /></button>}
                                                {!r.withdrawn && ['owed', 'address_in'].includes(r.status) && (
                                                    <button className={btnQuiet} onClick={() => setEdit({ row: r, addr: { ...BLANK_ADDR, ...(r.address ?? {}), line2: r.address?.line2 ?? '', phone: r.address?.phone ?? '' } })}>
                                                        {r.address ? 'Edit address' : 'Type address'}
                                                    </button>
                                                )}
                                                {!r.withdrawn && r.status === 'address_in' && (
                                                    <button className={btnGold} onClick={() => setPosting({ row: r, carrier: '', tracking: '', note: r.note ?? '' })}><Truck size={13} /> Mark posted</button>
                                                )}
                                                {r.status === 'posted' && <button className={btnQuiet} onClick={() => setAsk({ kind: 'delivered', row: r })}><Check size={13} /> Delivered</button>}
                                                {['owed', 'address_in'].includes(r.status) && <button className={btnQuiet} onClick={() => setAsk({ kind: 'not_needed', row: r })}>Not posted</button>}
                                                {['posted', 'delivered', 'not_needed'].includes(r.status) && <button className={btnQuiet} onClick={() => setAsk({ kind: 'open', row: r })}><Undo2 size={13} /> Reopen</button>}
                                            </div>
                                        </div>
                                    </div>

                                    {editing && (
                                        <div className="mt-4 grid grid-cols-2 gap-3 max-w-2xl">
                                            {[['name', 'Full name', 100], ['line1', 'Address line 1', 100], ['line2', 'Address line 2 (optional)', 100], ['city', 'Town or city', 60], ['postcode', 'Postcode (UK)', 10], ['phone', 'Phone (optional)', 24]].map(([k, ph, max]) => (
                                                <input key={k} className={input} maxLength={max} placeholder={ph} value={edit.addr[k]}
                                                    onChange={e => setEdit(x => ({ ...x, addr: { ...x.addr, [k]: e.target.value } }))} />
                                            ))}
                                            <div className="col-span-2 flex gap-2">
                                                <button className={btnGold} onClick={saveAddress}><Save size={13} /> Save address</button>
                                                <button className={btnQuiet} onClick={() => setEdit(null)}><X size={13} /> Cancel</button>
                                            </div>
                                        </div>
                                    )}
                                    {post && (
                                        <div className="mt-4 grid grid-cols-3 gap-3 max-w-2xl">
                                            <input className={input} maxLength={40} placeholder="Carrier · e.g. Royal Mail" value={posting.carrier} onChange={e => setPosting(x => ({ ...x, carrier: e.target.value }))} />
                                            <input className={input} maxLength={80} placeholder="Tracking number (optional)" value={posting.tracking} onChange={e => setPosting(x => ({ ...x, tracking: e.target.value }))} />
                                            <input className={input} maxLength={300} placeholder="Team note (optional)" value={posting.note} onChange={e => setPosting(x => ({ ...x, note: e.target.value }))} />
                                            <div className="col-span-3 flex items-center gap-2">
                                                <button className={btnGold} onClick={() => mark(r, 'posted', posting)}><Truck size={13} /> Mark posted</button>
                                                <button className={btnQuiet} onClick={() => setPosting(null)}><X size={13} /> Cancel</button>
                                                <span className="text-[11px] text-[#999999]">The winner sees the carrier and tracking in the app.</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </Section>

            <Confirm open={ask?.kind === 'not_needed'} title={`Don’t post ${ask?.row?.prize ?? ''}?`}
                body="For a prize handed over in person, sent as a code, or declined. The app stops asking for an address and says the team is sorting it out directly."
                confirmLabel="Not posted" onCancel={() => setAsk(null)} onConfirm={() => mark(ask.row, 'not_needed')} />
            <Confirm open={ask?.kind === 'delivered'} title={`Mark ${ask?.row?.prize ?? ''} delivered?`}
                body="The app shows it as delivered and the card goes away."
                confirmLabel="Delivered" onCancel={() => setAsk(null)} onConfirm={() => mark(ask.row, 'delivered')} />
            <Confirm open={ask?.kind === 'open'} danger title="Reopen this delivery?"
                body="It goes back to waiting: posted and delivered dates, carrier and tracking are cleared. The address and the note stay."
                confirmLabel="Reopen" onCancel={() => setAsk(null)} onConfirm={() => mark(ask.row, 'open')} />
        </>
    );
}

// ── Screens ──────────────────────────────────────────────────────────────────

/**
 * The Series on a TV: ONE screen for every TV, one link. It is not a gym's
 * screen (nothing on it is per gym or per member), so it has no gym row: its
 * key, its on/off switch and the city it names live in system_config
 * (series_screen_key, series_screen, series_screen_city), created here on
 * first use. powr.life/series-tv?k=<key>. Send the one link to any gym that
 * wants it on a TV; a new key kills every copy of the old link at once.
 */
function ScreensTab() {
    const toast = useToast();
    const { user } = useAuth();
    const [cfg, setCfg] = useState(null);
    const [city, setCity] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmKey, setConfirmKey] = useState(false);
    // Open/Preview use this admin's own host so they work from localhost and
    // branch previews; the copied link is canonical (powr.life).
    const here = typeof window !== 'undefined' ? window.location.origin : 'https://powr.life';

    const load = useCallback(async () => {
        const { data, error } = await supabase.from('system_config').select('key, value').in('key', SCREEN_KEYS);
        if (error) { toast.error(error.message); setCfg({}); return; }
        const map = Object.fromEntries((data ?? []).map(r => [r.key, r.value]));
        setCfg(map);
        setCity(map.series_screen_city ?? 'London');
    }, [toast]);
    useEffect(() => { load(); }, [load]);

    const write = async (rows, action, meta) => {
        setBusy(true);
        const stamp = { updated_at: new Date().toISOString(), updated_by: user.id };
        const { error } = await supabase.from('system_config').upsert(rows.map(r => ({ ...r, ...stamp })), { onConflict: 'key' });
        setBusy(false);
        if (error) { toast.error(rpcError(error)); return false; }
        await logAction(user.id, action, 'system_config', 'series_screen', meta);
        await load();
        return true;
    };

    const make = async () => {
        if (await write([
            { key: 'series_screen_key', value: newScreenKey(b => crypto.getRandomValues(b)), description: 'Key in the Series screen link (powr.life/series-tv?k=). Make a new one from Series → Screens to kill every old link.' },
            { key: 'series_screen', value: 'on', description: 'The Series screen on TVs: on or off. Pauses every TV at once.' },
            { key: 'series_screen_city', value: city.trim(), description: 'The city the Series screen speaks for ("all of London"). Blank names none.' },
        ], 'series_screen_created', {})) toast.success('The Series screen link is made');
    };
    const setOn = async (on) => {
        if (await write([{ key: 'series_screen', value: on ? 'on' : 'off' }], on ? 'series_screen_resumed' : 'series_screen_paused', {})) {
            toast.success(on ? 'Series screen live on every TV' : 'Series screen paused on every TV');
        }
    };
    const saveCity = async () => {
        if (await write([{ key: 'series_screen_city', value: city.trim() }], 'series_screen_city', { city: city.trim() })) toast.success(city.trim() ? `The screen now speaks for ${city.trim()}` : 'The screen names no city');
    };
    const rotate = async () => {
        setConfirmKey(false);
        if (await write([{ key: 'series_screen_key', value: newScreenKey(b => crypto.getRandomValues(b)) }], 'series_screen_key_rotated', {})) toast.success('New link made: every TV on the old link goes blank until you open this one');
    };
    const copy = async (text) => {
        try { await navigator.clipboard.writeText(text); toast.success('Link copied'); } catch { toast.error('Copy failed'); }
    };

    if (!cfg) return <Loading />;
    const key = cfg.series_screen_key;
    const on = cfg.series_screen !== 'off';
    const link = key ? seriesScreenUrl(key) : null;

    return (
        <>
            <Section title="The Series on TVs"
                blurb="One screen for every TV. It plays by itself: the countdown to the round, how it works, the seven prizes, Squad Builder and a QR code to join. It reads the season, the round dates and the prizes from this page, so it changes as a round opens, runs and ends. Nothing on it is per gym, so send the same link to any gym that wants it on a TV."
                right={<a className={btnQuiet} href={`${here}/series-tv?preview=sample`} target="_blank" rel="noopener noreferrer"><Eye size={13} /> Preview with sample data</a>}>
                {!key ? (
                    <div className={`${card} p-10 text-center`}>
                        <Tv size={34} className="mx-auto text-[#CCCCCC] mb-4" />
                        <p className="text-[11px] uppercase tracking-[0.3em] text-[#888888] font-black mb-6">The screen link isn’t made yet</p>
                        <div className="flex items-center justify-center gap-3 flex-wrap">
                            <Field label="City it speaks for" hint="“One leaderboard for all of London.” Blank says “everyone”.">
                                <input className={`${input} w-56 bg-white`} value={city} onChange={e => setCity(e.target.value)} placeholder="London" />
                            </Field>
                            <button className={btnGold} disabled={busy} onClick={make}><KeyRound size={13} /> Make the link</button>
                        </div>
                    </div>
                ) : (
                    <div className={`${card} p-6 sm:p-8 space-y-7`}>
                        <div className="flex items-center justify-between gap-4 flex-wrap">
                            <div className="flex items-center gap-3">
                                <Pill color={on ? '#10B981' : '#9CA3AF'}>{on ? 'Live on every TV' : 'Paused on every TV'}</Pill>
                                <span className="text-[11.5px] text-[#999999]">Refreshes itself every minute.</span>
                            </div>
                            {on
                                ? <button className={btnQuiet} disabled={busy} onClick={() => setOn(false)}><Pause size={13} /> Pause</button>
                                : <button className={btnGold} disabled={busy} onClick={() => setOn(true)}><Play size={13} /> Resume</button>}
                        </div>

                        <div>
                            <div className="text-[9.5px] font-black uppercase tracking-[0.25em] text-[#999999] mb-2">The link</div>
                            <div className="flex items-center gap-3 flex-wrap">
                                <code className="text-[12px] font-mono text-[#555555] bg-[#F4F4F1] border border-[#EAEAE5] rounded-lg px-3 py-2 select-all break-all">{link}</code>
                                <button className={btnGold} onClick={() => copy(link)}><Copy size={13} /> Copy link</button>
                                <a className={btnQuiet} href={seriesScreenUrl(key, null, here)} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Open</a>
                            </div>
                            <p className="text-[11px] text-[#999999] mt-2 leading-relaxed">Open it in the TV’s browser and press F11. Anyone with the link can open it; if it gets out, make a new one.</p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-end border-t border-[#F0F0EC] pt-6 max-w-xl">
                            <Field label="City it speaks for" hint="“One leaderboard for all of London.” Blank says “everyone”.">
                                <input className={`${input} bg-white`} value={city} onChange={e => setCity(e.target.value)} placeholder="London"
                                    onKeyDown={e => { if (e.key === 'Enter' && city.trim() !== (cfg.series_screen_city ?? '').trim()) saveCity(); }} />
                            </Field>
                            <button className={btnQuiet} disabled={busy || city.trim() === (cfg.series_screen_city ?? '').trim()} onClick={saveCity}><Save size={13} /> Save</button>
                        </div>

                        <div className="border-t border-[#F0F0EC] pt-6">
                            <button className={btnDanger} disabled={busy} onClick={() => setConfirmKey(true)}><RefreshCw size={13} /> Make a new link</button>
                        </div>
                    </div>
                )}
            </Section>

            <Confirm open={confirmKey} danger title="Make a new link?"
                body="Every TV on the old link goes blank until you open the new one on it."
                confirmLabel="Make a new link" onCancel={() => setConfirmKey(false)} onConfirm={rotate} />
        </>
    );
}
