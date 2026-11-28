/**
 * Render tests for the onboarding finale (app/(onboarding)/onboarding-achievement.tsx):
 * a recap of what the member switched on, their real total, and — on iPhone
 * with Always on — the heads-up about the prompt iOS shows by itself a few
 * days later. The invite code is no longer asked here; it is still applied
 * here, and a wrong one can still be fixed here.
 */

import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });
import { Alert, Platform } from 'react-native';

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');
    const Icon = (props: any) => React.createElement(Text, null, props.name);
    return { Ionicons: Icon };
});
const mockMarkComplete = jest.fn();
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ markOnboardingComplete: mockMarkComplete }) }));
jest.mock('@/lib/api/email', () => ({ sendWelcomeEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/api/points', () => ({
    awardBonus: jest.fn().mockResolvedValue({ earned: 0 }),
    fetchPointsSummary: jest.fn(),
}));
const mockRpc = jest.fn();
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@/lib/social/inviteCodePaste', () => ({
    clipboardMayHoldCode: jest.fn().mockResolvedValue(false),
    readInviteCodeFromClipboard: jest.fn().mockResolvedValue(null),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { OnboardingCardContext, type OnboardingCardApi } from '@/components/onboarding/OnboardingCardContext';
import { fetchPointsSummary } from '@/lib/api/points';
import { EMPTY_CARD, type CardState } from '@/lib/onboarding/card';
import OnboardingAchievementScreen from '@/app/(onboarding)/onboarding-achievement';

const FULL: Partial<CardState> = {
    created: true,
    name: 'Maya Brooks',
    handle: 'mayabrooks',
    gymName: 'Northpoint Strength',
    location: 'on',
    auto: 'on',
    health: 'on',
    alerts: 'on',
    balance: 159,
    streak: 7,
};

function renderFinale(state: Partial<CardState> = FULL) {
    const settleBalance = jest.fn().mockResolvedValue(state.balance ?? 0);
    const api: OnboardingCardApi = {
        state: { ...EMPTY_CARD, ...state },
        patch: jest.fn(),
        award: jest.fn().mockResolvedValue(0),
        earn: jest.fn().mockResolvedValue(undefined),
        flyTo: jest.fn().mockResolvedValue(undefined),
        shine: jest.fn(),
        hydrate: jest.fn().mockResolvedValue(undefined),
        settleBalance,
        backLocked: false,
        lockBack: jest.fn(),
        registerFlights: jest.fn(),
    };
    render(
        <OnboardingCardContext.Provider value={api}>
            <OnboardingAchievementScreen />
        </OnboardingCardContext.Provider>,
    );
    return { settleBalance };
}

let osRestore: { restore: () => void } | null = null;
beforeEach(async () => {
    jest.clearAllMocks();
    osRestore?.restore();
    osRestore = null;
    mockParams = {};
    await AsyncStorage.clear();
    mockMarkComplete.mockResolvedValue({ error: null });
    (fetchPointsSummary as jest.Mock).mockResolvedValue({ balance: 159, totalEarned: 159 });
    mockRpc.mockResolvedValue({ data: { success: true }, error: null });
});

describe('onboarding finale', () => {
    it('greets them by name with their real total, not a fixed line', async () => {
        const { settleBalance } = renderFinale();
        expect(await screen.findByText('Maya.')).toBeTruthy();
        expect(screen.getByText('BANKED SO FAR · 159 POWR')).toBeTruthy();
        // 500 is Level 2: the ledger's total decides how far there is to go.
        expect(await screen.findByText('341 to Level 2')).toBeTruthy();
        expect(settleBalance).toHaveBeenCalled();
        expect(screen.queryByText('7 days already locked in.')).toBeNull();
        expect(screen.queryByText('+20 POWR')).toBeNull();
    });

    it('recaps what they switched on, with their gym by name', async () => {
        mockParams = { streakDays: '7', totalSessions: '9', activeDays: '7' };
        renderFinale();
        expect(await screen.findByText('Northpoint Strength')).toBeTruthy();
        expect(screen.getByText('Auto check-in on')).toBeTruthy();
        expect(screen.getByText('Apple Health')).toBeTruthy();
        expect(screen.getByText('7 days in')).toBeTruthy();
        expect(screen.getByText('Alerts')).toBeTruthy();
        expect(screen.getByText('On')).toBeTruthy();
    });

    it('is honest about what was not switched on', async () => {
        renderFinale({ ...FULL, gymName: null, auto: 'off', health: 'off', alerts: 'off', streak: 0, balance: 40 });
        expect(await screen.findByText('No home gym yet')).toBeTruthy();
        expect(screen.getByText('Only with POWR open')).toBeTruthy();
        expect(screen.getByText('Not connected')).toBeTruthy();
        expect(screen.getByText('Off')).toBeTruthy();
    });

    it('shows "ask me at the gym" as pending', async () => {
        renderFinale({ ...FULL, auto: 'later' });
        expect(await screen.findByText('Asks at the gym')).toBeTruthy();
    });

    it('warns that iPhone will ask again, with the button to press — only when Always is on', async () => {
        renderFinale();
        expect(await screen.findByText('iPhone will double-check in a few days.')).toBeTruthy();
        expect(screen.getByText('Always Allow')).toBeTruthy();
    });

    it('has no such heads-up without Always, or on Android', async () => {
        renderFinale({ ...FULL, auto: 'later' });
        await screen.findByText('Maya.');
        expect(screen.queryByText('iPhone will double-check in a few days.')).toBeNull();

        screen.unmount();
        osRestore = jest.replaceProperty(Platform, 'OS', 'android');
        renderFinale();
        await screen.findByText('Maya.');
        expect(screen.queryByText('iPhone will double-check in a few days.')).toBeNull();
        expect(screen.getByText('Health Connect')).toBeTruthy();
    });

    it('does not ask for an invite code', async () => {
        renderFinale();
        await screen.findByText('Maya.');
        expect(screen.queryByPlaceholderText('INVITE CODE')).toBeNull();
        expect(screen.queryByText('Got an invite code from a friend?')).toBeNull();
    });

    it('completes onboarding and goes home when there is no code', async () => {
        renderFinale();
        fireEvent.press(await screen.findByText('LET\'S GO →'));
        await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)'));
        expect(mockMarkComplete).toHaveBeenCalled();
        expect(mockRpc).not.toHaveBeenCalled();
    });

    it('shows a receipt for a code given earlier and applies it on the way out', async () => {
        await AsyncStorage.setItem('pending_referral_code', 'ABCD2345');
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        renderFinale();
        expect(await screen.findByText(/Invite code .* you’ll both earn POWR/)).toBeTruthy();

        fireEvent.press(screen.getByText('LET\'S GO →'));
        await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('process_referral', { p_referral_code: 'ABCD2345' }));
        await waitFor(() => expect(alert).toHaveBeenCalled());
        expect(await AsyncStorage.getItem('pending_referral_code')).toBeNull();
    });

    it('opens the field here when the code comes back wrong — the one place it can be fixed', async () => {
        await AsyncStorage.setItem('pending_referral_code', 'WRONG999');
        mockRpc.mockResolvedValue({ data: { success: false, error: 'invalid_code' }, error: null });
        const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
            // "Fix code"
            buttons?.[1]?.onPress?.();
        });
        renderFinale();
        fireEvent.press(await screen.findByText('LET\'S GO →'));

        expect(await screen.findByPlaceholderText('INVITE CODE')).toBeTruthy();
        expect(screen.getByText('Check that invite code')).toBeTruthy();
        expect(alert).toHaveBeenCalled();
        // They are still here, not waved through with a code that did not apply.
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });
});
