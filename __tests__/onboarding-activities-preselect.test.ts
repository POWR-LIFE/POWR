import { CATALOG_BY_SLUG, toSelection } from '@/constants/activityCatalog';
import {
    DEFAULT_SELECTIONS,
    FEATURED_MOVE_SLUGS,
    countObservedTypes,
    moveTiles,
    observedLabelList,
    preselectFromObserved,
    toggleMove,
} from '@/lib/onboarding/activities';

const pick = (slug: string) => toSelection(CATALOG_BY_SLUG[slug]);

describe('countObservedTypes', () => {
    it('counts pickable session types and drops sleep/unknown/garbage', () => {
        expect(countObservedTypes([
            { type: 'running' }, { type: 'running' }, { type: 'sleep' }, { type: 'nonsense' }, { type: null }, { type: 'cycling' },
        ])).toEqual({ running: 2, cycling: 1 });
    });
});

describe('DEFAULT_SELECTIONS', () => {
    it('ticks nothing for the member — Gym included', () => {
        // Gym used to start ticked, and all 56 of 56 members who finished kept
        // it: the answer told us nothing and everyone was treated as a gym-goer.
        expect(DEFAULT_SELECTIONS).toEqual([]);
    });
});

describe('preselectFromObserved', () => {
    it('is empty when nothing was observed', () => {
        expect(preselectFromObserved({}, { max: 3 })).toEqual([]);
    });

    it('puts observed buckets first, most sessions first, and adds nothing of its own', () => {
        const picks = preselectFromObserved({ running: 1, cycling: 4 }, { max: 3 });
        expect(picks.map(p => p.bucket)).toEqual(['cycling', 'running']);
    });

    it('caps at max', () => {
        const picks = preselectFromObserved({ running: 2, cycling: 2, walking: 5, gym: 1 }, { max: 3 });
        expect(picks.map(p => p.bucket)).toEqual(['walking', 'running', 'cycling']);
    });

    it('ticks gym when it was actually observed', () => {
        const picks = preselectFromObserved({ gym: 3, walking: 1 }, { max: 3 });
        expect(picks.map(p => p.bucket)).toEqual(['gym', 'walking']);
    });

    it('still fills from explicit defaults when a caller passes them', () => {
        const picks = preselectFromObserved({ running: 1 }, { max: 3, defaults: [pick('gym')] });
        expect(picks.map(p => p.bucket)).toEqual(['running', 'gym']);
    });
});

describe('observedLabelList', () => {
    it('joins only the observed picks, in English', () => {
        const picks = preselectFromObserved({ running: 1, cycling: 4 }, { max: 3 });
        expect(observedLabelList(picks, { running: 1, cycling: 4 })).toBe('cycling and running');
        expect(observedLabelList(picks, {})).toBe('');
    });
});

describe('moveTiles', () => {
    it('shows the featured eight, Gym first, before a search', () => {
        const tiles = moveTiles('', []);
        expect(tiles.map(t => t.slug)).toEqual([...FEATURED_MOVE_SLUGS]);
        expect(tiles[0].slug).toBe('gym');
        expect(tiles).toHaveLength(8);
    });

    it('every featured slug is a real catalog entry', () => {
        for (const slug of FEATURED_MOVE_SLUGS) expect(CATALOG_BY_SLUG[slug]).toBeDefined();
    });

    it('searches the whole catalog, capped at eight tiles', () => {
        expect(moveTiles('padel', []).map(t => t.slug)).toEqual(['padel']);
        expect(moveTiles('a', []).length).toBeLessThanOrEqual(8);
        expect(moveTiles('zzzz', [])).toEqual([]);
    });

    it('keeps a pick made through search on screen once the search is cleared', () => {
        const tiles = moveTiles('', [pick('gym'), pick('padel')]);
        expect(tiles).toHaveLength(8);
        expect(tiles.map(t => t.slug)).toContain('padel');
        // …by taking the place of an unpicked tile, never a picked one.
        expect(tiles.map(t => t.slug)).toContain('gym');
    });
});

describe('toggleMove', () => {
    it('adds a pick to the next free ring', () => {
        const r = toggleMove([pick('gym')], CATALOG_BY_SLUG.running, 3);
        expect(r.kind).toBe('added');
        expect(r.next.map(s => s.slug)).toEqual(['gym', 'running']);
        expect(r.kind === 'added' && r.index).toBe(1);
    });

    it('removes a pick that is tapped again', () => {
        const r = toggleMove([pick('gym'), pick('running')], CATALOG_BY_SLUG.gym, 3);
        expect(r.kind).toBe('removed');
        expect(r.next.map(s => s.slug)).toEqual(['running']);
    });

    it('swaps within a scoring bucket instead of spending a second ring', () => {
        // Football and Padel both score as 'sports' — one ring between them.
        const r = toggleMove([pick('gym'), pick('football')], CATALOG_BY_SLUG.padel, 3);
        expect(r.kind).toBe('swapped');
        expect(r.next.map(s => s.slug)).toEqual(['gym', 'padel']);
        expect(r.kind === 'swapped' && r.index).toBe(1);
    });

    it('refuses a fourth pick and changes nothing', () => {
        const three = [pick('gym'), pick('running'), pick('yoga')];
        const r = toggleMove(three, CATALOG_BY_SLUG.cycling, 3);
        expect(r.kind).toBe('full');
        expect(r.next).toEqual(three);
    });

    it('still swaps within a bucket when all three rings are taken', () => {
        const three = [pick('gym'), pick('running'), pick('football')];
        const r = toggleMove(three, CATALOG_BY_SLUG.padel, 3);
        expect(r.kind).toBe('swapped');
        expect(r.next.map(s => s.slug)).toEqual(['gym', 'running', 'padel']);
    });

    it('does not mutate the selections it was given', () => {
        const before = [pick('gym')];
        toggleMove(before, CATALOG_BY_SLUG.running, 3);
        expect(before.map(s => s.slug)).toEqual(['gym']);
    });
});
