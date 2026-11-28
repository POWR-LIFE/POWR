/**
 * Android-variant render tests for the Auto check-in and Alerts steps.
 * jest-expo runs as iOS by default and the sibling suite asserts that side;
 * here Platform.OS is stubbed to 'android'.
 *
 * Android is the same step in the same place, but its "all the time" request
 * opens the system's own location list rather than a one-time dialog — so a
 * member who comes back without choosing it stays on the page with an escape
 * link (there is no spent prompt to route around), and the battery-exemption
 * page still follows a grant.
 */

import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });
import { Animated, Platform } from 'react-native';

const noopAnimation = { start: jest.fn(), stop: jest.fn(), reset: jest.fn() } as any;
beforeAll(() => {
    jest.spyOn(Animated, 'timing').mockReturnValue(noopAnimation);
    jest.spyOn(Animated, 'sequence').mockReturnValue(noopAnimation);
    jest.spyOn(Animated, 'loop').mockReturnValue(noopAnimation);
    // Plain data property in RN 0.81, so replaceProperty (not a getter spy).
    jest.replaceProperty(Platform, 'OS', 'android');
});

// ── Mocks (same surface as the iOS suite) ────────────────────────────────────
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({}),
}));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/components/PermissionFixScreen', () => {
    const React = require('react');
    const { Pressable, Text } = require('react-native');
    return {
        __esModule: true,
        default: ({ kind, onClose }: { kind: string | null; onClose: () => void }) =>
            kind ? React.createElement(Pressable, { onPress: onClose }, React.createElement(Text, null, `fix:${kind}`)) : null,
    };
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
    hasPromptedBatteryOptimization: jest.fn(),
    markBatteryOptimizationPrompted: jest.fn().mockResolvedValue(undefined),
    requestBatteryOptimizationExemption: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/context/GeofenceContext', () => ({ armAfterPermissionGrant: jest.fn().mockResolvedValue(undefined) }));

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
import { awardBonus } from '@/lib/api/points';
import { hasPromptedBatteryOptimization, markBatteryOptimizationPrompted } from '@/lib/batteryOptimization';
import { recordAlwaysDeferredToGym, recordLocationOnboardingDeclined } from '@/lib/locationPrompt';
import OnboardingPermissionBackgroundScreen from '@/app/(onboarding)/onboarding-permission-background';
import OnboardingNotificationsScreen from '@/app/(onboarding)/onboarding-notifications';

const asMock = (fn: unknown) => fn as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    asMock(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'granted', canAskAgain: true });
    asMock(Location.getBackgroundPermissionsAsync).mockResolvedValue({ status: 'undetermined', canAskAgain: true });
    asMock(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'granted', canAskAgain: true, android: { accuracy: 'fine' } });
    asMock(Location.requestBackgroundPermissionsAsync).mockResolvedValue({ status: 'granted' });
    asMock(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'undetermined' });
    asMock(hasPromptedBatteryOptimization).mockResolvedValue(true);
    mockRequestPermissions.mockResolvedValue(true);
});

describe('Auto check-in step on Android', () => {
    it('names the two options the way Android does', async () => {
        render(<OnboardingPermissionBackgroundScreen />);
        expect(await screen.findByText('All the time')).toBeTruthy();
        expect(screen.getByText('Only while in use')).toBeTruthy();
        expect(screen.getByText('TURN ON AUTO CHECK-IN')).toBeTruthy();
        expect(screen.getByText('+30 POWR')).toBeTruthy();
    });

    it('stays on the page with an escape link when they come back without "all the time"', async () => {
        asMock(Location.requestBackgroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: true });
        render(<OnboardingPermissionBackgroundScreen />);
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        // No Settings walkthrough: Android's request IS the settings list, and
        // the button opens it again.
        expect(await screen.findByText('Continue without allowing')).toBeTruthy();
        expect(screen.queryByText('Choose Always')).toBeNull();
        expect(screen.getByText('TURN ON AUTO CHECK-IN')).toBeTruthy();
        expect(mockRouter.push).not.toHaveBeenCalled();
        expect(awardBonus).not.toHaveBeenCalled();

        fireEvent.press(screen.getByText('Continue without allowing'));
        expect(recordLocationOnboardingDeclined).toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health');
    });

    it('follows a grant with the battery-exemption page, once, then moves on', async () => {
        jest.useFakeTimers();
        asMock(hasPromptedBatteryOptimization).mockResolvedValue(false);
        render(<OnboardingPermissionBackgroundScreen />);
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));

        await waitFor(() => expect(awardBonus).toHaveBeenCalledWith('location_always'));
        await act(async () => { jest.advanceTimersByTime(800); });
        expect(await screen.findByText('fix:battery')).toBeTruthy();
        expect(markBatteryOptimizationPrompted).toHaveBeenCalled();
        expect(mockRouter.push).not.toHaveBeenCalled();

        // Allowed, skipped or backed out — every exit continues the journey.
        fireEvent.press(screen.getByText('fix:battery'));
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health');
    });

    it('goes straight on after a grant when the battery page has been shown before', async () => {
        jest.useFakeTimers();
        render(<OnboardingPermissionBackgroundScreen />);
        fireEvent.press(await screen.findByText('TURN ON AUTO CHECK-IN'));
        await waitFor(() => expect(awardBonus).toHaveBeenCalledWith('location_always'));
        await act(async () => { jest.advanceTimersByTime(800); });
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
        expect(screen.queryByText('fix:battery')).toBeNull();
    });

    it('offers "ask me at the gym" here too', async () => {
        render(<OnboardingPermissionBackgroundScreen />);
        fireEvent.press(await screen.findByText('Ask me at the gym instead'));
        expect(recordAlwaysDeferredToGym).toHaveBeenCalled();
        expect(Location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health');
    });
});

describe('Alerts step on Android', () => {
    it('asks on the CTA and advances on a grant', async () => {
        render(<OnboardingNotificationsScreen />);
        fireEvent.press(await screen.findByText('ENABLE ALERTS'));
        await waitFor(() => expect(mockRequestPermissions).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/onboarding-achievement', params: {} }),
        );
    });

    it('skips the step where the system grants alerts without asking (Android 12 and older)', async () => {
        asMock(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted' });
        render(<OnboardingNotificationsScreen />);
        await waitFor(() =>
            expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/onboarding-achievement', params: {} }),
        );
        expect(screen.queryByText('ENABLE ALERTS')).toBeNull();
    });
});
