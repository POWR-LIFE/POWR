/**
 * The member card's state — lib/onboarding/card.ts. Pure rules: what the card
 * shows for a given set of permissions, and how its balance may move.
 */

import {
    EMPTY_CARD,
    MAX_CARD_RINGS,
    autoCheckInLabelKey,
    autoCheckInPlainKey,
    cardReducer,
    firstName,
    locationCardState,
    type CardState,
} from '@/lib/onboarding/card';
import { APP_RESOURCES } from '../shared/i18n/app';

const move = (slug: string) => ({ slug, label: slug, bucket: slug as any });

describe('cardReducer', () => {
    it('patches fields', () => {
        const next = cardReducer(EMPTY_CARD, { type: 'patch', patch: { name: 'Maya Brooks', handle: 'mayabrooks', created: true } });
        expect(next).toMatchObject({ name: 'Maya Brooks', handle: 'mayabrooks', created: true });
        expect(EMPTY_CARD.name).toBe(''); // not mutated
    });

    it('never holds more picks than the card has rings', () => {
        const next = cardReducer(EMPTY_CARD, { type: 'patch', patch: { moves: ['gym', 'running', 'yoga', 'cycling'].map(move) } });
        expect(next.moves).toHaveLength(MAX_CARD_RINGS);
    });

    it('raises the balance by what was earned', () => {
        let s = cardReducer(EMPTY_CARD, { type: 'earn', amount: 20 });
        s = cardReducer(s, { type: 'earn', amount: 30 });
        expect(s.balance).toBe(50);
    });

    it('ignores an earn that is not a positive amount', () => {
        const start: CardState = { ...EMPTY_CARD, balance: 40 };
        for (const amount of [0, -5, NaN, Infinity]) {
            expect(cardReducer(start, { type: 'earn', amount }).balance).toBe(40);
        }
    });

    it('a patched balance never makes points visibly disappear', () => {
        // A late, stale read of the ledger arriving after a bonus has landed.
        const start: CardState = { ...EMPTY_CARD, balance: 40 };
        expect(cardReducer(start, { type: 'patch', patch: { balance: 20 } }).balance).toBe(40);
        expect(cardReducer(start, { type: 'patch', patch: { balance: 60 } }).balance).toBe(60);
    });

    it('settling uses the ledger\'s own figure exactly, even when it is lower', () => {
        // The finale shows their real total, not this sitting's running tally.
        const start: CardState = { ...EMPTY_CARD, balance: 165 };
        expect(cardReducer(start, { type: 'settle', balance: 159 }).balance).toBe(159);
        expect(cardReducer(start, { type: 'settle', balance: NaN }).balance).toBe(165);
        expect(cardReducer(start, { type: 'settle', balance: -1 }).balance).toBe(165);
    });

    it('resets to the empty card', () => {
        expect(cardReducer({ ...EMPTY_CARD, name: 'x', balance: 9 }, { type: 'reset' })).toEqual(EMPTY_CARD);
    });
});

describe('locationCardState', () => {
    const base = { deferredToGym: false, alwaysAnswered: false } as const;

    it('is live when Always is granted — whatever was chosen before', () => {
        expect(locationCardState({ ...base, foreground: 'granted', background: 'granted', deferredToGym: true }))
            .toEqual({ location: 'on', auto: 'on' });
    });

    it('shows "ask me at the gym" as pending, not as a refusal', () => {
        expect(locationCardState({ ...base, foreground: 'granted', background: 'undetermined', deferredToGym: true }))
            .toEqual({ location: 'on', auto: 'later' });
    });

    it('says so plainly when location only works with the app open', () => {
        expect(locationCardState({ ...base, foreground: 'granted', background: 'denied', alwaysAnswered: true }))
            .toEqual({ location: 'on', auto: 'off' });
    });

    it('says nothing about auto check-in before it has been asked', () => {
        expect(locationCardState({ ...base, foreground: 'granted', background: 'undetermined' }))
            .toEqual({ location: 'on', auto: null });
    });

    it('has no auto state at all without location', () => {
        expect(locationCardState({ ...base, foreground: 'denied', background: 'denied', alwaysAnswered: true }))
            .toEqual({ location: 'off', auto: null });
        expect(locationCardState({ ...base, foreground: 'undetermined', background: 'undetermined' }))
            .toEqual({ location: null, auto: null });
    });
});

describe('auto check-in wording', () => {
    const english = (APP_RESOURCES as any).en.onboarding.card.auto as Record<string, string>;
    const leaf = (key: string | null) => key && english[key.split('.').pop()!];

    it('has a line for every state the card can be in, and none before it is asked', () => {
        expect(leaf(autoCheckInLabelKey({ auto: 'on', location: 'on' }))).toBe('AUTO CHECK-IN ON');
        expect(leaf(autoCheckInLabelKey({ auto: 'later', location: 'on' }))).toBe('ASKS AT THE GYM');
        expect(leaf(autoCheckInLabelKey({ auto: 'off', location: 'on' }))).toBe('ONLY WITH POWR OPEN');
        expect(autoCheckInLabelKey({ auto: null, location: 'on' })).toBeNull();
        expect(autoCheckInLabelKey({ auto: null, location: null })).toBeNull();
    });

    it('location being off wins over any auto state', () => {
        expect(leaf(autoCheckInLabelKey({ auto: 'on', location: 'off' }))).toBe('LOCATION OFF');
        expect(leaf(autoCheckInPlainKey({ auto: null, location: 'off' }))).toBe('Location off');
    });

    it('the sentence-case form mirrors the label, state for state', () => {
        for (const auto of ['on', 'later', 'off'] as const) {
            expect(autoCheckInPlainKey({ auto, location: 'on' })).toBe(`${autoCheckInLabelKey({ auto, location: 'on' })}Plain`);
            expect(leaf(autoCheckInPlainKey({ auto, location: 'on' }))).toBeTruthy();
        }
        expect(autoCheckInPlainKey({ auto: null, location: 'on' })).toBeNull();
    });
});

describe('firstName', () => {
    it('takes the first word of a name', () => {
        expect(firstName('Maya Brooks')).toBe('Maya');
        expect(firstName('  Maya   Brooks ')).toBe('Maya');
        expect(firstName('Cher')).toBe('Cher');
        expect(firstName('')).toBe('');
    });
});
