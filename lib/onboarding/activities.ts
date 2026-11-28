/**
 * Pure helpers for the onboarding activities step ("Move"). Free of
 * React/Supabase so the selection rules can be unit-tested directly.
 *
 * The step is the third of seven (2026-11): the easiest and most personal
 * screen comes first, and every later ask can speak to what was picked. Nothing
 * is ticked for the member. Gym used to start ticked, and all 56 of the 56
 * members who finished kept it — so the answer told us nothing and the app
 * treated every one of them as a gym-goer.
 *
 * Sessions a watch has already synced still pre-tick the picker
 * (`preselectFromObserved`): that only happens for someone resuming onboarding
 * after connecting one, and it is their own data, not a default.
 */

import { ACTIVITIES, type ActivityType } from '@/constants/activities';
import {
    CATALOG_BY_SLUG,
    genericEntryForBucket,
    searchCatalog,
    selectionLabel,
    toSelection,
    type ActivitySelection,
    type CatalogActivity,
} from '@/constants/activityCatalog';
import i18n from '@/lib/i18n';

/**
 * What onboarding starts with: nothing. (Until 2026-11 Gym started ticked for
 * everyone, opt-out rather than opt-in.)
 */
export const DEFAULT_SELECTIONS: ActivitySelection[] = [];

/**
 * The eight tiles shown before a search, Gym first. Chosen to cover the picks
 * members actually make without a wall of ~45 chips; everything else is one
 * search away.
 */
export const FEATURED_MOVE_SLUGS = ['gym', 'running', 'walking', 'cycling', 'hiit', 'yoga', 'swimming', 'football'] as const;

export const MAX_MOVE_TILES = FEATURED_MOVE_SLUGS.length;

/**
 * The tiles to draw: search results while searching, otherwise the featured
 * eight — with any pick that is not among them swapped in over the last
 * unpicked tile, so a pick made through search never disappears from view.
 */
export function moveTiles(query: string, selections: readonly ActivitySelection[]): CatalogActivity[] {
    if (query.trim()) return searchCatalog(query).slice(0, MAX_MOVE_TILES);
    const tiles = FEATURED_MOVE_SLUGS.map(slug => CATALOG_BY_SLUG[slug]).filter(Boolean);
    const shown = new Set(tiles.map(a => a.slug));
    const extras = selections.map(s => CATALOG_BY_SLUG[s.slug]).filter((a): a is CatalogActivity => !!a && !shown.has(a.slug));
    const picked = new Set(selections.map(s => s.slug));
    for (let i = tiles.length - 1; i >= 0 && extras.length > 0; i--) {
        if (!picked.has(tiles[i].slug)) tiles[i] = extras.pop()!;
    }
    return tiles;
}

export type MoveToggle =
    | { kind: 'added'; next: ActivitySelection[]; index: number }
    | { kind: 'swapped'; next: ActivitySelection[]; index: number }
    | { kind: 'removed'; next: ActivitySelection[] }
    | { kind: 'full'; next: ActivitySelection[] };

/**
 * Tapping a tile. One pick per scoring bucket — each pick powers one ring, so
 * a second activity in the same bucket takes the first one's place (Padel
 * replaces Football) rather than collapsing two picks into one ring. `index`
 * is the ring the pick lands in.
 */
export function toggleMove(
    selections: readonly ActivitySelection[],
    activity: CatalogActivity,
    max: number,
): MoveToggle {
    const current = [...selections];
    if (current.some(s => s.slug === activity.slug)) {
        return { kind: 'removed', next: current.filter(s => s.slug !== activity.slug) };
    }
    const sameBucket = current.findIndex(s => s.bucket === activity.bucket);
    if (sameBucket >= 0) {
        current[sameBucket] = toSelection(activity);
        return { kind: 'swapped', next: current, index: sameBucket };
    }
    if (current.length >= max) return { kind: 'full', next: current };
    return { kind: 'added', next: [...current, toSelection(activity)], index: current.length };
}

/** Distinct session types → count, from raw session rows. Sleep/unknown dropped. */
export function countObservedTypes(rows: ReadonlyArray<{ type?: string | null }> | null | undefined): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const r of rows ?? []) {
        const t = r?.type;
        if (!t || !(t in ACTIVITIES) || ACTIVITIES[t as ActivityType].hideFromPicker) continue;
        counts[t] = (counts[t] ?? 0) + 1;
    }
    return counts;
}

/**
 * Pre-selection: the observed buckets first (most sessions first, stable on
 * ties by ACTIVITY order), then the defaults fill any free slot, capped at
 * `max`. With nothing observed this is exactly the defaults.
 */
export function preselectFromObserved(
    observed: Record<string, number>,
    opts: { defaults?: ActivitySelection[]; max: number },
): ActivitySelection[] {
    const defaults = opts.defaults ?? DEFAULT_SELECTIONS;
    const out: ActivitySelection[] = [];
    const seen = new Set<string>();
    const push = (s: ActivitySelection | null) => {
        if (!s || seen.has(s.bucket) || out.length >= opts.max) return;
        seen.add(s.bucket);
        out.push(s);
    };
    const order = Object.keys(ACTIVITIES);
    const observedBuckets = Object.entries(observed)
        .filter(([, n]) => n > 0)
        .sort((a, b) => (b[1] - a[1]) || (order.indexOf(a[0]) - order.indexOf(b[0])))
        .map(([t]) => t as ActivityType);
    for (const b of observedBuckets) {
        const entry = genericEntryForBucket(b);
        push(entry ? toSelection(entry) : null);
    }
    for (const d of defaults) push(d);
    return out;
}

/**
 * "running and cycling" / "running, cycling and swimming" for the subhead, in
 * the language on screen. Hermes has no Intl.ListFormat, so the joiners come
 * from the catalog (activities:list.*).
 */
export function observedLabelList(selections: ActivitySelection[], observed: Record<string, number>): string {
    const labels = selections.filter(s => (observed[s.bucket] ?? 0) > 0).map(s => selectionLabel(s).toLowerCase());
    if (labels.length === 0) return '';
    if (labels.length === 1) return labels[0];
    if (labels.length === 2) return i18n.t('activities:list.pair', { first: labels[0], second: labels[1] });
    return i18n.t('activities:list.last', {
        rest: labels.slice(0, -1).join(i18n.t('activities:list.separator')),
        last: labels[labels.length - 1],
    });
}

/**
 * How many activities observedLabelList names — the count its subhead plural
 * should use (it/them, lo/los). Testing that list for " and " only works in
 * English.
 */
export function observedPickCount(selections: ActivitySelection[], observed: Record<string, number>): number {
    return selections.filter(s => (observed[s.bucket] ?? 0) > 0).length;
}
