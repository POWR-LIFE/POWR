/**
 * Render tests for the two onboarding steps that ask for a permission on a
 * page of their own:
 *
 *  - app/(onboarding)/onboarding-permission-background.tsx — Auto check-in,
 *    the ask for "Always" location. Asked after the gym step, by the gym's
 *    name, with a third way out ("ask me at the gym") that leaves iOS's
 *    one-time prompt unspent.
 *  - app/(onboarding)/onboarding-notifications.tsx — Alerts.
 *
 * (The first, "While Using" location ask lives on the gym step now — see
 * onboarding-gym.render.test.tsx.)
 *
 * Native deps are mocked; the real flow helpers run, so these exercise the
 * copy, the request wiring and the skip/advance routing. jest-expo runs as iOS
 * by default; the Android variants are in the sibling suite.
 */

import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });
import { Animated, Linking } from 'react-native';

// RN's Easing.bezier is broken under jest in this repo (`_bezier is not a
// function` the moment any timing animation starts), so neutralise the Animated
// composers — these tests assert content and wiring, not motion.
const noopAnimation = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any;
beforeAll(() => {
    jest.spyOn(Animated, 'timing').mockReturnValue(noopAnimation);
    jest.spyOn(Animated, 'sequence').mockReturnValue(noopAnimation);
    jest.spyOn(Animated, 'loop').mockReturnValue(noopAnimation);
});

// ── Mocks ─────────────────────────────────────────────────────────────────────
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
    useRouter: () => mockRouter,
    useLocalSearchParams: () => mockParams,
}));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/components/GeometricBackground', () => {
    const React = require('react');
    const { View } = require('react-native');
    return { __esModule: true, default: () => React.createElement(View) };
});

jest.mock('@/components/PermissionFixScreen', () => {
    const React = require('react');
    const { Text } = require('react-native');
    return { __esModule: true, default: ({ kind }: { kind: string | null }) => (kind ? React.createElement(Text, null, `fix:${kind}`) : null) };
});

jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');
    const Icon = (props: any) => React.createElement(Text, null, props.name);
    return { Ionicons: Icon, MaterialCommunityIcons: Icon };
});

jest.mock('expo-location', () => ({
    getForegroundPermissionsAsync: jest.fn(),
    getBackgroundPermissionsAsync: jest.fn(),
    requestForegroundPermissionsAsync: jest.fn(),
    requestBackgroundPermissionsAsync: jest.fn(),
}));

jest.mock('expo-notifications', () => ({
    getPermissionsAsync: jest.fn(),
}));

jest.mock('@/lib/api/points', () => ({
    awardBonus: jest.fn().mockResolvedValue({ earned: 30 }),
}));

jest.mock('@/lib/batteryOptimization', () => ({
    hasPromptedBatteryOptimization: jest.fn().mockResolvedValue(true),
    markBatteryOptimizationPrompted: jest.fn().mockResolvedValue(undefined),
    requestBatteryOptimizationExemption: jest.fn().mockResolvedValue(undefined),
}));

const mockArm = jest.fn().mockResolvedValue(undefined);
jest.mock('@/context/GeofenceContext', () => ({ armAfterPermissionGrant: () => mockArm() }));

const mockRequestPermissions = jest.fn();
jest.mock('@/context/NotificationsContext', () => ({
    useNotifications: () => ({ requestPermissions: mockRequestPermissions }),
}));

jest.mock('@/lib/notificationPrompt', () => ({
    recordOnboardingDeclined: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/locationPrompt', () => ({
    recordLocationOnboardingDeclined: jest.fn().mockResolvedValue(undefined),
    recordAlwaysDeferredToGym: jest.fn().mockResolvedValue(undefined),
    recordAlwaysGranted: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/api/onboardingSync', () => ({ setOnboardingOwnsBackfill: jest.fn() }));
jest.mock('@/lib/analytics', () => ({ trackEvent: jest.fn() }));

import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { OnboardingCardContext, type OnboardingCardApi } from '@/components/onboarding/OnboardingCardContext';
import { trackEvent } from '@/lib/analytics';
import { awardBonus } from '@/lib/api/points';
import {
    recordAlwaysDeferredToGym,
    recordAlwaysGranted,
    recordLocationOnboardingDeclined,
} from '@/lib/locationPrompt';
import { recordOnboardingDeclined } from '@/lib/notificationPrompt';
import { EMPTY_CARD, type CardState } from '@/lib/onboarding/card';
import OnboardingPermissionBackgroundScreen from '@/app/(onboarding)/onboarding-permission-background';
import OnboardingNotificationsScreen from '@/app/(onboarding)/onboarding-notifications';

const asMock = (fn: unknown) => fn as jest.Mock;

/** A stand-in for the layout's provider that records what the step tells the card. */
function makeCard(state: Partial<CardState> = {}) {
    const patch = jest.fn();
    const award = jest.fn(async (type: string) => { const r = await awardBonus(type); return r.earned; });
    const api: OnboardingCardApi = {
        state: { ...EMPTY_CARD, created: true, ...state },
        patch,
        award,
        earn: jest.fn().mockResolvedValue(undefined),
        flyTo: jest.fn().mockResolvedValue(undefined),
        shine: jest.fn(),
        hydrate: jest.fn().mockResolvedValue(undefined),
        settleBalance: jest.fn().mockResolvedValue(null),
        backLocked: false,
        lockBack: jest.fn(),
        registerFlights: jest.fn(),
    };
    return { api, patch, award };
}

function renderAuto(state: Partial<CardState> = { gymName: 'Northpoint Strength', location: 'on' }) {
    const card = makeCard(state);
    render(
        <OnboardingCardContext.Provider value={card.api}>
            <OnboardingPermissionBackgroundScreen />
        </OnboardingCardContext.Provider>,
    );
    return card;
}

const askStages = (ask: string) => asMock(trackEvent).mock.calls
    .filter(([name, props]) => name === 'onboarding_ask' && props.ask === ask)
    .map(([, props]) => props.stage);

beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockParams = {};
    asMock(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'granted', canAskAgain: true });
    asMock(Location.getBackgroundPermissionsAsync).mockResolvedValue({ status: 'undetermined', canAskAgain: true });
    asMock(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'granted', canAskAgain: true });
    asMock(Location.requestBackgroundPermissionsAsync).mockResolvedValue({ status: 'granted' });
    asMock(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'undetermined' });
    mockRequestPermissions.mockResolvedValue(true);
});

describe('Auto check-in step (the "Always" ask)', () => {
    it('asks about their gym by name, with the two answers iOS is about to offer', async () => {
        renderAuto();
        expect(await screen.findByText('Northpoint Strength')).toBeTruthy();
        expect(screen.getByText('It counts.')).toBeTruthy();
        // The push it buys, about their gym.
        expect(screen.getByText('Northpoint Strength. Session started.')).toBeTruthy();
        // The choice, in the system's own words.
        expect(screen.getByText('Always')).toBeTruthy();
        expect(screen.getByText('Counts from your pocket')).toBeTruthy();
        expect(screen.getByText('While using')).toBeTruthy();
        expect(screen.getByText('Only with POWR open')).toBeTruthy();
        // The bonus sits on the ask that matters.
        expect(screen.getByText('TURN ON AUTO CHECK-IN')).toBeTruthy();
        expect(screen.getByText('+30 POWR')).toBeTruthy();
        // Nothing is requested on arrival.
        expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    });

    it('speaks about any gym when they have not chosen one', async () => {
        renderAuto({ gymName: null, location: 'on' });
        expect(await screen.findByText('ANY GYM ON THE MAP')).toBeTruthy();
        expect(screen.getByText('Arrival detected — session started.')).toBeTruthy();
    });

    it('on a grant: the card goes live, +30 is asked for, geofences arm, and it moves on', async () => {
        jest.useFakeTimers();
        const { patch, award } = renderAuto();
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        await waitFor(() => expect(Location.requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(patch).toHaveBeenCalledWith({ location: 'on', auto: 'on' }));
        expect(award).toHaveBeenCalledWith('location_always', expect.anything());
        expect(awardBonus).toHaveBeenCalledWith('location_always');
        expect(recordAlwaysGranted).toHaveBeenCalled();
        await waitFor(() => expect(mockArm).toHaveBeenCalled());

        // A beat for the card to go live, then on to Connect.
        expect(mockRouter.push).not.toHaveBeenCalled();
        await act(async () => { jest.advanceTimersByTime(800); });
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
        expect(askStages('always')).toEqual(['shown', 'tapped', 'answered']);
    });

    it('"ask me at the gym" leaves the prompt unspent and is not a refusal', async () => {
        const { patch } = renderAuto();
        fireEvent.press(await screen.findByText('Ask me at the gym instead'));

        expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
        expect(recordAlwaysDeferredToGym).toHaveBeenCalled();
        expect(patch).toHaveBeenCalledWith({ auto: 'later' });
        expect(awardBonus).not.toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health');
        expect(askStages('always')).toEqual(['shown', 'deferred']);
    });

    it('on a refusal: shows the three taps through Settings instead of a text alert', async () => {
        asMock(Location.requestBackgroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: false });
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
        const { patch } = renderAuto();
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        expect(await screen.findByText('Always.')).toBeTruthy();
        expect(screen.getByText('Open Settings')).toBeTruthy();
        expect(screen.getByText('Location')).toBeTruthy();
        expect(screen.getByText('Choose Always')).toBeTruthy();
        expect(patch).toHaveBeenCalledWith({ auto: 'off' });
        expect(awardBonus).not.toHaveBeenCalled();
        // It stays on the step: they have not been waved through.
        expect(mockRouter.push).not.toHaveBeenCalled();

        fireEvent.press(screen.getByText('OPEN SETTINGS'));
        expect(openSettings).toHaveBeenCalled();

        fireEvent.press(screen.getByText('Remind me at the gym'));
        expect(recordLocationOnboardingDeclined).toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health');
    });

    it('opens on the Settings route when iOS has already shown its one prompt', async () => {
        asMock(Location.getBackgroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: false });
        renderAuto();
        expect(await screen.findByText('Choose Always')).toBeTruthy();
        expect(screen.queryByText('TURN ON AUTO CHECK-IN')).toBeNull();
    });

    it('shows it as on, without bouncing them forward, when Always is already granted', async () => {
        asMock(Location.getBackgroundPermissionsAsync).mockResolvedValue({ status: 'granted' });
        const { patch } = renderAuto();
        expect(await screen.findByText('CONTINUE')).toBeTruthy();
        expect(patch).toHaveBeenCalledWith({ location: 'on', auto: 'on' });
        expect(mockRouter.replace).not.toHaveBeenCalled();
        expect(mockRouter.push).not.toHaveBeenCalled();
        fireEvent.press(screen.getByText('CONTINUE'));
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
    });

    it('asks for location first when they searched for their gym by name', async () => {
        jest.useFakeTimers();
        asMock(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'undetermined', canAskAgain: true });
        renderAuto({ gymName: 'Northpoint Strength', location: null });
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        await waitFor(() => expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(Location.requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(awardBonus).toHaveBeenCalledWith('location_always'));
        expect(awardBonus).toHaveBeenCalledWith('location_permission');
        await act(async () => { jest.advanceTimersByTime(800); });
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
    });

    it('moves on without the Always ask when that first location ask is refused', async () => {
        asMock(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'undetermined', canAskAgain: true });
        asMock(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: false });
        const { patch } = renderAuto({ gymName: null, location: null });
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
        expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
        expect(patch).toHaveBeenCalledWith({ location: 'off' });
        expect(recordLocationOnboardingDeclined).toHaveBeenCalled();
    });
});

describe('Alerts step', () => {
    function renderAlerts(state: Partial<CardState> = {}) {
        const card = makeCard(state);
        render(
            <OnboardingCardContext.Provider value={card.api}>
                <OnboardingNotificationsScreen />
            </OnboardingCardContext.Provider>,
        );
        return card;
    }

    it('shows one sample push about their gym and no drawing of the system dialog', async () => {
        renderAlerts({ gymName: 'Northpoint Strength' });
        expect(await screen.findByText('ENABLE ALERTS')).toBeTruthy();
        expect(screen.getByText('earn.')).toBeTruthy();
        expect(screen.getByText('48 min at Northpoint Strength. +50 POWR banked.')).toBeTruthy();
        expect(screen.queryByText('Don’t Allow')).toBeNull();
        // Untouched users see no way past except the prompt.
        expect(screen.queryByText('Continue without alerts')).toBeNull();
    });

    it('requests on the CTA, marks the card and advances to the finale', async () => {
        const { patch } = renderAlerts();
        fireEvent.press(await screen.findByText('ENABLE ALERTS'));
        await waitFor(() => expect(mockRequestPermissions).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/onboarding-achievement', params: {} }),
        );
        expect(patch).toHaveBeenCalledWith({ alerts: 'on' });
        expect(askStages('alerts')).toEqual(['shown', 'tapped', 'answered']);
    });

    it('carries the health-sync results through to the finale', async () => {
        mockParams = { streakDays: '5', totalSessions: '9', activeDays: '6' };
        renderAlerts();
        fireEvent.press(await screen.findByText('ENABLE ALERTS'));
        await waitFor(() =>
            expect(mockRouter.push).toHaveBeenCalledWith({
                pathname: '/onboarding-achievement',
                params: { streakDays: '5', totalSessions: '9', activeDays: '6' },
            }),
        );
    });

    it('stays on the page after a deny, starts the cool-off and reveals the escape link', async () => {
        mockRequestPermissions.mockResolvedValue(false);
        asMock(Notifications.getPermissionsAsync)
            .mockResolvedValueOnce({ status: 'undetermined' })
            .mockResolvedValue({ status: 'denied', canAskAgain: true });
        const { patch } = renderAlerts();
        fireEvent.press(await screen.findByText('ENABLE ALERTS'));

        expect(await screen.findByText('Continue without alerts')).toBeTruthy();
        expect(recordOnboardingDeclined).toHaveBeenCalled();
        expect(patch).toHaveBeenCalledWith({ alerts: 'off' });
        expect(mockRouter.push).not.toHaveBeenCalled();

        fireEvent.press(screen.getByText('Continue without alerts'));
        expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/onboarding-achievement', params: {} });
    });

    it('flips to OPEN SETTINGS when the dialog is burned', async () => {
        asMock(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: false });
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
        renderAlerts();
        fireEvent.press(await screen.findByText('OPEN SETTINGS'));
        expect(openSettings).toHaveBeenCalled();
        expect(mockRequestPermissions).not.toHaveBeenCalled();
        expect(screen.getByText('Continue without alerts')).toBeTruthy();
    });

    it('skips the ask entirely when alerts are already on', async () => {
        asMock(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted' });
        const { patch } = renderAlerts();
        await waitFor(() =>
            expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/onboarding-achievement', params: {} }),
        );
        expect(patch).toHaveBeenCalledWith({ alerts: 'on' });
        expect(screen.queryByText('ENABLE ALERTS')).toBeNull();
    });
});
