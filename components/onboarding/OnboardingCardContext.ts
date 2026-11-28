import { awardBonus } from '@/lib/api/points';
import { EMPTY_CARD, type CardState } from '@/lib/onboarding/card';
import { createContext, useContext, type ReactNode } from 'react';
import { type CardRect, type CardTarget } from './MemberCard';

/**
 * The member card's state, shared by every onboarding step.
 *
 * The provider (OnboardingCardProvider.tsx) lives in the onboarding layout
 * (app/(onboarding)/_layout.tsx), which is also where the card itself is drawn — once, above the steps, so it genuinely
 * never leaves the screen. Steps talk to it through this context.
 *
 * Two rules keep the card honest:
 *  - it mirrors things that are really stored (profile, OS permissions, the
 *    points ledger) and can be rebuilt from them at any time (`hydrate`), so a
 *    member who quits half-way comes back to the same card;
 *  - its balance only moves by amounts the server confirmed. A bonus that was
 *    already paid, or failed, adds nothing.
 *
 * A step rendered with no provider above it (a unit test, the settings
 * screens that reuse a step) gets a working no-op: `award` still asks the
 * server, nothing is drawn.
 */

/** Something on screen a coin or icon can fly from — any native view ref. */
export type FlightOrigin = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null | undefined;

export interface CardFlights {
    coin(from: CardRect | null, amount: number): Promise<void>;
    icon(from: CardRect | null, target: CardTarget, render: () => ReactNode): Promise<void>;
    shine(): void;
}

export interface OnboardingCardApi {
    state: CardState;
    patch(patch: Partial<CardState>): void;
    /**
     * Asks the server for a one-time bonus. If it pays, a coin flies from
     * `from` to the card and the balance rises by what was paid. Resolves to
     * the amount (0 when it was already paid or the request failed).
     */
    award(bonusType: string, from?: FlightOrigin): Promise<number>;
    /** Points the server has already banked (the history sync) — fly them in. */
    earn(amount: number, from?: FlightOrigin): Promise<void>;
    /** Fly an icon from a control to a part of the card, then run `land`. */
    flyTo(from: FlightOrigin, target: CardTarget, render: () => ReactNode): Promise<void>;
    shine(): void;
    /** Re-read everything the card mirrors (not the balance). */
    hydrate(): Promise<void>;
    /** Set the balance to the ledger's figure, exactly. */
    settleBalance(): Promise<number | null>;
    /** A step can hold the back button (mid-sync, or when it is being enforced). */
    backLocked: boolean;
    lockBack(locked: boolean): void;
    /** The layout registers the layer that draws flights. */
    registerFlights(flights: CardFlights | null): void;
}

export async function requestBonus(bonusType: string): Promise<number> {
    try {
        const res = await awardBonus(bonusType);
        const earned = Number(res?.earned ?? 0);
        return Number.isFinite(earned) && earned > 0 ? earned : 0;
    } catch {
        // Already awarded (409), offline, or a type the server does not know
        // yet — in every case nothing was paid, so nothing is shown.
        return 0;
    }
}

export function measureOrigin(from: FlightOrigin): Promise<CardRect | null> {
    return new Promise(resolve => {
        if (!from || typeof from.measureInWindow !== 'function') { resolve(null); return; }
        let settled = false;
        const done = (r: CardRect | null) => { if (!settled) { settled = true; resolve(r); } };
        try {
            from.measureInWindow((x, y, width, height) => done(Number.isFinite(x) && width > 0 ? { x, y, width, height } : null));
        } catch {
            done(null);
        }
        // A view that unmounted never calls back.
        setTimeout(() => done(null), 250);
    });
}

const NOOP_API: OnboardingCardApi = {
    state: EMPTY_CARD,
    patch: () => {},
    award: (bonusType) => requestBonus(bonusType),
    earn: async () => {},
    flyTo: async () => {},
    shine: () => {},
    hydrate: async () => {},
    settleBalance: async () => null,
    backLocked: false,
    lockBack: () => {},
    registerFlights: () => {},
};

export const OnboardingCardContext = createContext<OnboardingCardApi>(NOOP_API);

export function useOnboardingCard(): OnboardingCardApi {
    return useContext(OnboardingCardContext);
}
