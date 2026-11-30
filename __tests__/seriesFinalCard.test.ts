import {
    compactSteps, EMPTY_TOTALS, finalKind, finalStats, finalTiles, type FinalTotals, type FinalWin, formatDuration, topPct,
} from '@/lib/seriesFinalCard';

const win = (over: Partial<FinalWin>): FinalWin => ({ kind: 'place', place: 1, you: false, score: null, city: null, prize: null, sponsor: null, ...over });
const results = (winners: FinalWin[], slug = 'autumn-01') => ({ round: { slug }, winners });

describe('finalKind', () => {
    it('gives everyone the position card until the round’s results are announced', () => {
        expect(finalKind(null, 'autumn-01')).toEqual({ kind: 'position', win: null });
    });

    it('never crowns from another round’s results', () => {
        const r = results([win({ kind: 'place', place: 1, you: true })], 'autumn-00');
        expect(finalKind(r, 'autumn-01').kind).toBe('position');
    });

    it('crowns the announced 1st place', () => {
        const king = win({ kind: 'place', place: 1, you: true, prize: 'Hamper' });
        expect(finalKind(results([king, win({ place: 2 })]), 'autumn-01')).toEqual({ kind: 'king', win: king });
    });

    it('gives 2nd, 3rd and the named prizes the prize card', () => {
        const second = win({ place: 2, you: true });
        expect(finalKind(results([win({ place: 1 }), second]), 'autumn-01')).toEqual({ kind: 'prize', win: second });
        const streak = win({ kind: 'hot_streak', place: 1, you: true, score: 15 });
        expect(finalKind(results([win({ place: 1 }), streak]), 'autumn-01')).toEqual({ kind: 'prize', win: streak });
    });

    it('leaves everyone who won nothing on the position card', () => {
        expect(finalKind(results([win({ place: 1 }), win({ kind: 'draw', place: 1 })]), 'autumn-01').kind).toBe('position');
    });
});

const totals: FinalTotals = {
    gym: { n: 21, sec: 51_600 }, run: { n: 6, km: 38.4 }, walk: { n: 12, steps: 84_000 }, ride: { n: 3, km: 62 }, other: { n: 2 },
};

describe('finalTiles', () => {
    it('shows gym, running, walking and cycling in that order, four at most', () => {
        expect(finalTiles(totals).map((t) => t.key)).toEqual(['gym', 'run', 'walk', 'ride']);
        expect(finalTiles(totals)[0]).toEqual({ key: 'gym', n: 21, extra: { unit: 'duration', value: 51_600 } });
    });

    it('drops what you didn’t do and lets the rest move up, never a 0', () => {
        const t = { ...totals, run: { n: 0, km: 0 }, ride: { n: 0, km: 0 } };
        expect(finalTiles(t).map((x) => x.key)).toEqual(['gym', 'walk', 'other']);
        expect(finalTiles(EMPTY_TOTALS)).toEqual([]);
        expect(finalTiles(null)).toEqual([]);
    });

    it('keeps the count but no number beside it when there’s none to show', () => {
        expect(finalTiles({ ...EMPTY_TOTALS, run: { n: 2, km: 0 } })).toEqual([{ key: 'run', n: 2, extra: null }]);
    });
});

describe('finalStats', () => {
    const base = { days: 15, roundDays: 16, rank: 47, total: 1512, trophies: 10, points: 612, totals };

    it('leads with the round for everyone off the top: active days, the top x%, trophies', () => {
        expect(finalStats('position', base)).toEqual([
            { key: 'days', value: 15, of: 16 },
            { key: 'top', value: 4 },
            { key: 'trophies', value: 10 },
            { key: 'gym', value: 21 },
        ]);
    });

    it('leads with the work for the King: gym visits, km run, days, trophies', () => {
        expect(finalStats('king', { ...base, rank: 1 }).map((x) => x.key)).toEqual(['gym', 'run', 'days', 'trophies']);
    });

    it('never shows a 0: a missing number gives its cell to the next', () => {
        const none = finalStats('king', { ...base, trophies: 0, totals: EMPTY_TOTALS });
        expect(none.map((x) => x.key)).toEqual(['days', 'points']);
        expect(finalStats('position', { ...base, trophies: 0, totals: null }).map((x) => x.key)).toEqual(['days', 'top']);
    });
});

describe('formatting', () => {
    it('rounds the top x% up, never to 0', () => {
        expect(topPct(47, 1512)).toBe(4);
        expect(topPct(1, 1512)).toBe(1);
        expect(topPct(1512, 1512)).toBe(100);
        expect(topPct(0, 10)).toBe(0);
    });

    it('writes gym time as hours and minutes', () => {
        expect(formatDuration(51_600)).toBe('14h 20m');
        expect(formatDuration(2_700)).toBe('45m');
    });

    it('shortens steps from 10,000 up', () => {
        const f = (n: number) => n.toLocaleString('en-GB');
        expect(compactSteps(84_000, f)).toBe('84k');
        expect(compactSteps(8_400, f)).toBe('8,400');
    });
});
