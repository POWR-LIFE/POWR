import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { fetchGymName, fetchProfile } from '@/lib/api/user';
import {
    alwaysHeadsUpFor,
    getLocationPromptState,
    isWhileUsingOnly,
    recordHeadsUpDismissed,
    type AlwaysHeadsUp,
} from '@/lib/locationPrompt';

/**
 * Whether Home should show the "Always" card, and which one.
 *
 * iOS asks about background location a second time, by itself, one to seven
 * days after "Always" is granted ("POWR has used your location 14 times in the
 * background…"). A third of the members who granted Always in onboarding
 * dropped back there, and nothing in the app prepared them for it — the prompt
 * can appear with POWR closed, so it has to be said in advance:
 *
 *  - `heads-up`  for the week after granting: it is coming, and "Always Allow"
 *                is the button that keeps check-ins.
 *  - `lost`      Always was granted on this phone and is not any more: the fix,
 *                where they will see it, the next time they open the app.
 *
 * Same shape as useSetupHealth: check on mount, re-check on foreground, null
 * when there is nothing to say. An inline card, not a fourth self-gating sheet.
 */
export function useAlwaysHeadsUp() {
    const [kind, setKind] = useState<AlwaysHeadsUp>(null);
    const [gymName, setGymName] = useState<string | null>(null);

    const check = useCallback(async () => {
        if (Platform.OS !== 'ios') { setKind(null); return; }
        const state = await getLocationPromptState();
        // Never granted on this phone since the card shipped: nothing to say,
        // and no need to touch the permission API.
        if (state.alwaysGrantedAt == null) { setKind(null); return; }
        const whileUsingOnly = await isWhileUsingOnly();
        const next = alwaysHeadsUpFor({ isIOS: true, whileUsingOnly, state, now: Date.now() });
        setKind(next);
        if (next) {
            // By name when they have a home gym — "Northpoint keeps counting".
            const profile = await fetchProfile().catch(() => null);
            const gym = profile?.preferred_gym_id ? await fetchGymName(profile.preferred_gym_id).catch(() => null) : null;
            setGymName(gym?.name ?? null);
        }
    }, []);

    useEffect(() => { check(); }, [check]);

    // They answer iOS's prompt, or flip the switch in Settings, outside the app.
    useEffect(() => {
        const sub = AppState.addEventListener('change', s => { if (s === 'active') check(); });
        return () => sub.remove();
    }, [check]);

    const dismiss = useCallback(async () => {
        setKind(null);
        await recordHeadsUpDismissed();
    }, []);

    return { kind, gymName, dismiss, recheck: check };
}
