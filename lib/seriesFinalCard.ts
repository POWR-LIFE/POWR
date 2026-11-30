/**
 * What the Series final card says once a round is over
 * (components/share/SeriesFinalCard.tsx, Elliot's design of 30 Nov 2026):
 * which of the three cards you get, the activity tiles and the line of
 * numbers under them. Pure, so the choices are pinned by
 * __tests__/seriesFinalCard.test.ts. Every number comes from the server:
 * get_series_board, get_series_results, get_honours and your own
 * activity_sessions rows inside the round. Never a 0 on the card: a number
 * you don't have gives its place to one you do, or the cell goes.
 */

/** A winner as get_series_results sends it (the fields the card reads). */
export type FinalWin = {
    kind: 'place' | 'draw' | 'city' | 'patient_zero' | 'hot_streak' | 'biggest_mover' | 'rookie';
    place: number;
    you: boolean;
    score?: number | null;
    city: string | null;
    prize: string | null;
    sponsor: string | null;
};

/** The three cards: the round's 1st (the King), any other prize, everyone else. */
export type FinalKind = 'king' | 'prize' | 'position';

/**
 * Your card. Only an ANNOUNCED result for THIS round makes a King or a prize
 * card (get_series_results sends announced rounds only): until then everyone,
 * the leader too, gets the position card. Never crowns anyone early.
 */
export function finalKind(
    results: { round: { slug: string }; winners: FinalWin[] } | null,
    slug: string,
): { kind: FinalKind; win: FinalWin | null } {
    if (!results || results.round.slug !== slug) return { kind: 'position', win: null };
    const mine = results.winners.filter((w) => w.you);
    const king = mine.find((w) => w.kind === 'place' && w.place === 1);
    if (king) return { kind: 'king', win: king };
    // One prize each, so a member holds at most one; places first if the server ever sends two.
    const win = mine.find((w) => w.kind === 'place') ?? mine[0] ?? null;
    return win ? { kind: 'prize', win } : { kind: 'position', win: null };
}

/** Your round, from your own sessions between its start and its end (fetchSeriesFinalTotals). */
export type FinalTotals = {
    gym: { n: number; sec: number };
    run: { n: number; km: number };
    /** Walking rows are the day's steps: one a day, so n = days with steps. */
    walk: { n: number; steps: number };
    ride: { n: number; km: number };
    /** HIIT, yoga, sports, swims…: any other workout. */
    other: { n: number };
};

export const EMPTY_TOTALS: FinalTotals = { gym: { n: 0, sec: 0 }, run: { n: 0, km: 0 }, walk: { n: 0, steps: 0 }, ride: { n: 0, km: 0 }, other: { n: 0 } };

export type FinalTileKey = 'gym' | 'run' | 'walk' | 'ride' | 'other';
export type FinalTile = {
    key: FinalTileKey;
    n: number;
    /** The tile's right-hand number: time in the gym, km, steps. Null = the count alone. */
    extra: { unit: 'duration' | 'km' | 'steps'; value: number } | null;
};

/** The activity tiles, as on the design: gym, running, walking, cycling, then anything else. Only what you did, four at most. */
export function finalTiles(t: FinalTotals | null): FinalTile[] {
    if (!t) return [];
    const all: FinalTile[] = [
        { key: 'gym', n: t.gym.n, extra: t.gym.sec >= 60 ? { unit: 'duration', value: t.gym.sec } : null },
        { key: 'run', n: t.run.n, extra: t.run.km >= 0.1 ? { unit: 'km', value: t.run.km } : null },
        { key: 'walk', n: t.walk.n, extra: t.walk.steps > 0 ? { unit: 'steps', value: t.walk.steps } : null },
        { key: 'ride', n: t.ride.n, extra: t.ride.km >= 0.1 ? { unit: 'km', value: t.ride.km } : null },
        { key: 'other', n: t.other.n, extra: null },
    ];
    return all.filter((x) => x.n > 0).slice(0, 4);
}

export type FinalStatKey = 'days' | 'top' | 'trophies' | 'gym' | 'run' | 'points';
export type FinalStat = { key: FinalStatKey; value: number; of?: number };

/**
 * The line of numbers. The King's leads with the work (gym visits, km run),
 * as on the design; everyone else's with the round (active days, the top x%
 * you finished in). Trophies close both. Four at most, none of them 0.
 * ("Places climbed" on the design needs a field the server doesn't keep.)
 */
export function finalStats(kind: FinalKind, d: {
    days: number;
    roundDays: number;
    rank: number;
    total: number;
    trophies: number;
    points: number;
    totals: FinalTotals | null;
}): FinalStat[] {
    const days: FinalStat = { key: 'days', value: d.days, of: d.roundDays };
    const top: FinalStat = { key: 'top', value: topPct(d.rank, d.total) };
    const trophies: FinalStat = { key: 'trophies', value: d.trophies };
    const t = d.totals ?? EMPTY_TOTALS;
    const list: FinalStat[] = kind === 'king'
        ? [
            { key: 'gym', value: t.gym.n },
            { key: 'run', value: Math.round(t.run.km * 10) / 10 },
            days,
            trophies,
            { key: 'points', value: d.points },
        ]
        : [days, top, trophies, { key: 'gym', value: t.gym.n }];
    return list.filter((x) => x.value > 0).slice(0, 4);
}

/** The top x% you finished in: #47 of 1,512 is the top 4% (always rounded up, never "top 0%"). */
export function topPct(rank: number, total: number): number {
    if (rank <= 0) return 0;
    return Math.min(100, Math.max(1, Math.ceil((rank / Math.max(rank, total)) * 100)));
}

/** "14h 20m", "45m": time in the gym. */
export function formatDuration(sec: number): string {
    const m = Math.round(sec / 60);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

/** "84k" from 10,000 up, the number as it is below. */
export function compactSteps(n: number, format: (n: number) => string): string {
    return n >= 10_000 ? `${Math.round(n / 1000)}k` : format(n);
}
