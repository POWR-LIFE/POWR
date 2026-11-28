/**
 * The member card's state, as pure data. Free of React, Supabase and the
 * permission modules so the rules can be unit-tested directly.
 *
 * The card is the one thing on screen for the whole of onboarding: every
 * answer and permission adds something to it. It is NOT a second source of
 * truth — each field mirrors something that is really stored elsewhere (the
 * profile, the OS permission, the points ledger), which is what lets a member
 * who quits half-way come back to the same card.
 */

import { type ActivitySelection } from '@/constants/activityCatalog';

/**
 * Where automatic check-ins stand — the card's main state, because it is the
 * one that decides whether a gym visit with the app closed earns anything.
 *
 *  - `on`     "Always" is granted: the card is live.
 *  - `later`  the member chose "ask me at the gym": iOS's one-time prompt is
 *             still unspent. Pending, not a refusal.
 *  - `off`    location works only while POWR is open.
 *  - `null`   not asked yet.
 */
export type AutoCheckInState = 'on' | 'later' | 'off' | null;

/** A connection the member has switched on, refused, or not yet been asked for. */
export type SwitchState = 'on' | 'off' | null;

export interface CardState {
    /** The card has been created — true from the profile step onwards. */
    created: boolean;
    name: string;
    handle: string;
    /** Up to three picks; each lights one ring. */
    moves: ActivitySelection[];
    gymName: string | null;
    /** Foreground location. `off` = refused, so the map cannot place them. */
    location: SwitchState;
    auto: AutoCheckInState;
    health: SwitchState;
    alerts: SwitchState;
    /** Display name of a connected wearable brand, if any. */
    wearable: string | null;
    /** POWR banked so far. Only ever raised by amounts the server confirmed. */
    balance: number;
    streak: number;
}

export const EMPTY_CARD: CardState = {
    created: false,
    name: '',
    handle: '',
    moves: [],
    gymName: null,
    location: null,
    auto: null,
    health: null,
    alerts: null,
    wearable: null,
    balance: 0,
    streak: 0,
};

export const MAX_CARD_RINGS = 3;

export type CardAction =
    | { type: 'patch'; patch: Partial<CardState> }
    | { type: 'earn'; amount: number }
    /** The ledger's own figure — exact, even when it is lower than the running tally. */
    | { type: 'settle'; balance: number }
    | { type: 'reset' };

export function cardReducer(state: CardState, action: CardAction): CardState {
    switch (action.type) {
        case 'patch': {
            const next = { ...state, ...action.patch };
            if (action.patch.moves) next.moves = action.patch.moves.slice(0, MAX_CARD_RINGS);
            // A balance can be corrected to the server's figure but a patch
            // never lowers it below what this sitting has already shown — a
            // late, stale read must not make points visibly disappear.
            if (action.patch.balance != null) next.balance = Math.max(state.balance, Math.max(0, Math.round(action.patch.balance)));
            return next;
        }
        case 'earn': {
            const amount = Math.round(action.amount);
            if (!Number.isFinite(amount) || amount <= 0) return state;
            return { ...state, balance: state.balance + amount };
        }
        case 'settle': {
            const balance = Math.round(action.balance);
            if (!Number.isFinite(balance) || balance < 0) return state;
            return { ...state, balance };
        }
        case 'reset':
            return EMPTY_CARD;
    }
}

/**
 * What the OS says about location, folded into the card's two fields. A
 * deferral ("ask me at the gym") only shows while it is still true — the
 * moment Always is granted the card is live, whatever was chosen before.
 */
export function locationCardState(input: {
    foreground: 'granted' | 'denied' | 'undetermined';
    background: 'granted' | 'denied' | 'undetermined';
    /** The member chose "ask me at the gym" and has not been asked since. */
    deferredToGym: boolean;
    /** The Always ask has been answered (or iOS will not show it again). */
    alwaysAnswered: boolean;
}): Pick<CardState, 'location' | 'auto'> {
    if (input.foreground !== 'granted') {
        return { location: input.foreground === 'denied' ? 'off' : null, auto: null };
    }
    if (input.background === 'granted') return { location: 'on', auto: 'on' };
    if (input.deferredToGym) return { location: 'on', auto: 'later' };
    return { location: 'on', auto: input.alwaysAnswered ? 'off' : null };
}

/** The translation key for the card's auto check-in line; null when there is nothing to say yet. */
export function autoCheckInLabelKey(state: Pick<CardState, 'auto' | 'location'>): string | null {
    if (state.location === 'off') return 'onboarding:card.auto.locationOff';
    switch (state.auto) {
        case 'on': return 'onboarding:card.auto.on';
        case 'later': return 'onboarding:card.auto.later';
        case 'off': return 'onboarding:card.auto.off';
        default: return null;
    }
}

/** The same state as a sentence-case phrase, for the recap and the back of the card. */
export function autoCheckInPlainKey(state: Pick<CardState, 'auto' | 'location'>): string | null {
    if (state.location === 'off') return 'onboarding:card.auto.locationOffPlain';
    switch (state.auto) {
        case 'on': return 'onboarding:card.auto.onPlain';
        case 'later': return 'onboarding:card.auto.laterPlain';
        case 'off': return 'onboarding:card.auto.offPlain';
        default: return null;
    }
}

/** First name for "You're set, Maya." — the whole name when it is one word. */
export function firstName(name: string): string {
    return name.trim().split(/\s+/)[0] ?? '';
}
