import { type ActivitySelection } from '@/constants/activityCatalog';
import { useAuth } from '@/context/AuthContext';
import { fetchBalance } from '@/lib/api/points';
import { fetchGymName, fetchProfile } from '@/lib/api/user';
import { getLocationPromptState } from '@/lib/locationPrompt';
import { EMPTY_CARD, cardReducer, locationCardState, type CardState } from '@/lib/onboarding/card';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useCallback, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { type CardTarget } from './MemberCard';
import {
    OnboardingCardContext,
    measureOrigin,
    requestBonus,
    type CardFlights,
    type FlightOrigin,
    type OnboardingCardApi,
} from './OnboardingCardContext';

/**
 * Holds the member card's state for the onboarding layout, and knows how to
 * rebuild it from what is really stored. Kept apart from the context itself so
 * a step under test does not pull in the permission modules just to read it.
 */

function selectionsFromMetadata(meta: Record<string, unknown> | undefined): ActivitySelection[] {
    const raw = meta?.activity_selections;
    if (!Array.isArray(raw)) return [];
    return raw.filter((s): s is ActivitySelection =>
        !!s && typeof s.slug === 'string' && typeof s.label === 'string' && typeof s.bucket === 'string');
}

export function OnboardingCardProvider({ children }: { children: ReactNode }) {
    const { session } = useAuth();
    const [state, dispatch] = useReducer(cardReducer, EMPTY_CARD);
    const [backLocked, setBackLocked] = useState(false);
    const flights = useRef<CardFlights | null>(null);
    const hydrating = useRef(false);

    const patch = useCallback((p: Partial<CardState>) => dispatch({ type: 'patch', patch: p }), []);

    const earn = useCallback(async (amount: number, from?: FlightOrigin) => {
        if (!(amount > 0)) return;
        const origin = await measureOrigin(from);
        await flights.current?.coin(origin, amount);
        dispatch({ type: 'earn', amount });
    }, []);

    const award = useCallback(async (bonusType: string, from?: FlightOrigin) => {
        // Measure now: by the time the server answers, the control may be gone.
        const [origin, earned] = await Promise.all([measureOrigin(from), requestBonus(bonusType)]);
        if (earned > 0) {
            await flights.current?.coin(origin, earned);
            dispatch({ type: 'earn', amount: earned });
        }
        return earned;
    }, []);

    const flyTo = useCallback(async (from: FlightOrigin, target: CardTarget, render: () => ReactNode) => {
        const origin = await measureOrigin(from);
        await flights.current?.icon(origin, target, render);
    }, []);

    const shine = useCallback(() => flights.current?.shine(), []);

    const hydrate = useCallback(async () => {
        if (hydrating.current) return;
        hydrating.current = true;
        try {
            const meta = session?.user?.user_metadata as Record<string, unknown> | undefined;
            const [profile, fg, bg, notif, prompt] = await Promise.all([
                fetchProfile().catch(() => null),
                Location.getForegroundPermissionsAsync().catch(() => null),
                Location.getBackgroundPermissionsAsync().catch(() => null),
                Notifications.getPermissionsAsync().catch(() => null),
                getLocationPromptState(),
            ]);
            const next: Partial<CardState> = {};
            const name = (profile?.display_name ?? (meta?.full_name as string | undefined) ?? (meta?.name as string | undefined) ?? '').trim();
            if (name) next.name = name;
            if (profile?.username) next.handle = profile.username;
            if (name && profile?.username) next.created = true;

            const moves = selectionsFromMetadata(meta);
            if (moves.length) next.moves = moves;

            if (profile?.preferred_gym_id) {
                const gym = await fetchGymName(profile.preferred_gym_id).catch(() => null);
                if (gym?.name) next.gymName = gym.name;
            }

            if (fg) {
                Object.assign(next, locationCardState({
                    foreground: fg.status === 'granted' ? 'granted' : fg.status === 'denied' ? 'denied' : 'undetermined',
                    background: bg?.status === 'granted' ? 'granted' : bg?.status === 'denied' ? 'denied' : 'undetermined',
                    deferredToGym: prompt.deferredToGymAt != null,
                    alwaysAnswered: bg?.canAskAgain === false || prompt.onboardingDeclinedAt != null,
                }));
            }
            if (notif) {
                next.alerts = notif.status === 'granted' ? 'on' : notif.status === 'denied' ? 'off' : null;
            }
            patch(next);
        } finally {
            hydrating.current = false;
        }
    }, [session, patch]);

    const settleBalance = useCallback(async () => {
        try {
            const balance = await fetchBalance();
            if (typeof balance !== 'number' || !Number.isFinite(balance)) return null;
            // Exact, even if lower than this sitting's running tally: the
            // finale shows their real total.
            dispatch({ type: 'settle', balance });
            return balance;
        } catch {
            return null;
        }
    }, []);

    const api = useMemo<OnboardingCardApi>(() => ({
        state,
        patch,
        award,
        earn,
        flyTo,
        shine,
        hydrate,
        settleBalance,
        backLocked,
        lockBack: setBackLocked,
        registerFlights: (f) => { flights.current = f; },
    }), [state, patch, award, earn, flyTo, shine, hydrate, settleBalance, backLocked]);

    return <OnboardingCardContext.Provider value={api}>{children}</OnboardingCardContext.Provider>;
}
