/**
 * Render tests for the onboarding gym step (app/(onboarding)/onboarding-gym.tsx).
 *
 * This is where location is asked now — on the map it unlocks, not on a page
 * of its own four screens earlier. So the step has three faces: the locked map
 * with one button (not asked yet), the map with the gyms around them (granted),
 * and a search by name (refused, or their choice).
 *
 * Heavy/native deps (maps, location, image, vector-icons, router, the
 * Supabase-backed API + GeofenceContext functions) are mocked; the real pure
 * lib/onboarding/gym + flow helpers run.
 */

import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });

// ── Mocks ─────────────────────────────────────────────────────────────────────
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/components/GeometricBackground', () => {
    const React = require('react');
    const { View } = require('react-native');
    return { __esModule: true, default: () => React.createElement(View) };
});

jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');
    const Icon = (props: any) => React.createElement(Text, null, props.name);
    return { Ionicons: Icon, FontAwesome: Icon };
});

jest.mock('expo-image', () => {
    const React = require('react');
    const { View } = require('react-native');
    return { __esModule: true, Image: (props: any) => React.createElement(View, props) };
});

jest.mock('react-native-maps', () => {
    const React = require('react');
    const { View } = require('react-native');
    const MapView = React.forwardRef((props: any, ref: any) => {
        React.useImperativeHandle(ref, () => ({ animateToRegion: jest.fn() }));
        return React.createElement(View, null, props.children);
    });
    const Marker = (props: any) => React.createElement(View, null, props.children);
    return { __esModule: true, default: MapView, Marker, PROVIDER_GOOGLE: 'google' };
});

jest.mock('expo-location', () => ({
    getForegroundPermissionsAsync: jest.fn(),
    requestForegroundPermissionsAsync: jest.fn(),
    getLastKnownPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.12 } }),
    getCurrentPositionAsync: jest.fn().mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.12 } }),
    Accuracy: { Balanced: 3 },
}));

jest.mock('react-native-svg', () => {
    const React = require('react');
    const { View } = require('react-native');
    const Stub = (props: any) => React.createElement(View, null, props.children);
    return { __esModule: true, default: Stub, Svg: Stub, Circle: Stub, Line: Stub, Rect: Stub };
});

jest.mock('@/context/GeofenceContext', () => ({
    fetchNearbyGyms: jest.fn(),
    searchPartners: jest.fn(),
}));

jest.mock('@/lib/api/gyms', () => ({
    createGymRequest: jest.fn().mockResolvedValue({ error: null }),
    countGymsOnMap: jest.fn().mockResolvedValue(8008),
}));
jest.mock('@/lib/api/user', () => ({ setPreferredGym: jest.fn().mockResolvedValue({ error: null }) }));
jest.mock('@/lib/api/points', () => ({ awardBonus: jest.fn().mockResolvedValue({ earned: 20 }) }));
jest.mock('@/lib/analytics', () => ({ trackEvent: jest.fn() }));
jest.mock('@/lib/locationPrompt', () => ({ recordLocationOnboardingDeclined: jest.fn().mockResolvedValue(undefined) }));

import * as Location from 'expo-location';
import { fetchNearbyGyms, searchPartners } from '@/context/GeofenceContext';
import { trackEvent } from '@/lib/analytics';
import { createGymRequest } from '@/lib/api/gyms';
import { awardBonus } from '@/lib/api/points';
import { setPreferredGym } from '@/lib/api/user';
import { recordLocationOnboardingDeclined } from '@/lib/locationPrompt';
import OnboardingGymScreen from '@/app/(onboarding)/onboarding-gym';

// Minimal Partner shape the screen consumes.
function gym(over: { dbId: string; name: string; address?: string; lat?: number; lng?: number }) {
    return {
        id: `${over.dbId}-0`,
        dbId: over.dbId,
        name: over.name,
        description: '',
        category: 'Gym',
        status: 'open',
        address: over.address ?? '',
        area: '',
        pts: 0,
        distance: '',
        logoText: 'PG',
        logoUrl: undefined,
        logoBg: 'dark',
        logoLight: false,
        lat: over.lat ?? 51.5,
        lng: over.lng ?? -0.12,
        geofenceRadius: 25,
        isOpenNow: true,
    } as any;
}

const NEARBY = [
    gym({ dbId: 'g1', name: 'PureGym Shoreditch', address: 'Old St' }),
    gym({ dbId: 'g2', name: 'The Gym Aldgate', address: 'Aldgate' }),
];

const GRANTED = { status: 'granted', canAskAgain: true };
const UNDETERMINED = { status: 'undetermined', canAskAgain: true };
const REFUSED = { status: 'denied', canAskAgain: false };

beforeEach(() => {
    jest.clearAllMocks();
    (fetchNearbyGyms as jest.Mock).mockResolvedValue(NEARBY);
    (searchPartners as jest.Mock).mockResolvedValue([]);
    (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
    mockRouter.canGoBack.mockReturnValue(true);
});

describe('gym step — before location is asked', () => {
    beforeEach(() => {
        (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue(UNDETERMINED);
    });

    it('shows the locked map, a real count and one button — no list, no search', async () => {
        render(<OnboardingGymScreen />);
        expect(await screen.findByText('USE MY LOCATION')).toBeTruthy();
        expect(await screen.findByText('8,008 GYMS ON THE MAP')).toBeTruthy();
        expect(screen.getByText('+20 POWR')).toBeTruthy();
        expect(screen.queryByPlaceholderText('Search for your gym')).toBeNull();
        expect(fetchNearbyGyms).not.toHaveBeenCalled();
        // The prompt is never fired on arrival — only from the button.
        expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    });

    it('asks on the map, and on yes drops the gyms in and pays the bonus', async () => {
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
        render(<OnboardingGymScreen />);
        fireEvent.press(await screen.findByText('USE MY LOCATION'));

        expect(await screen.findByText('PureGym Shoreditch')).toBeTruthy();
        expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(awardBonus).toHaveBeenCalledWith('location_permission');
        expect(await screen.findByText('2 GYMS NEAR YOU')).toBeTruthy();
    });

    it('on no, falls back to searching by name and offers the way back through Settings', async () => {
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(REFUSED);
        render(<OnboardingGymScreen />);
        fireEvent.press(await screen.findByText('USE MY LOCATION'));

        expect(await screen.findByPlaceholderText('Search for your gym')).toBeTruthy();
        expect(screen.getByText(/Location is off, so search by name/)).toBeTruthy();
        expect(screen.getByText('Turn location on in Settings')).toBeTruthy();
        expect(awardBonus).not.toHaveBeenCalled();
        expect(fetchNearbyGyms).not.toHaveBeenCalled();
    });

    it('lets them search by name without ever answering the prompt', async () => {
        render(<OnboardingGymScreen />);
        fireEvent.press(await screen.findByText('Search by name instead'));

        expect(screen.getByPlaceholderText('Search for your gym')).toBeTruthy();
        expect(screen.getByText('Use my location instead')).toBeTruthy();
        expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();

        // Still unanswered, so the Always step can ask for both.
        fireEvent.press(screen.getByText('Carry on without a gym'));
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-permission-background'));
        expect(recordLocationOnboardingDeclined).not.toHaveBeenCalled();
    });

    it('logs the ask as shown, tapped and answered', async () => {
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue(GRANTED);
        render(<OnboardingGymScreen />);
        fireEvent.press(await screen.findByText('USE MY LOCATION'));
        await screen.findByText('PureGym Shoreditch');
        const stages = (trackEvent as jest.Mock).mock.calls
            .filter(([name, props]) => name === 'onboarding_ask' && props.ask === 'location')
            .map(([, props]) => props.stage);
        expect(stages).toEqual(['shown', 'tapped', 'answered']);
    });
});

describe('gym step — location refused before they got here', () => {
    it('goes straight to search, and skips the Always step on the way out', async () => {
        (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValue(REFUSED);
        render(<OnboardingGymScreen />);
        expect(await screen.findByPlaceholderText('Search for your gym')).toBeTruthy();
        expect(screen.queryByText('USE MY LOCATION')).toBeNull();

        fireEvent.press(screen.getByText('Carry on without a gym'));
        // Nothing on the Always page could be switched on: straight to Connect.
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-health'));
        // …and the decline is stamped, so Discover does not ask again this sitting.
        expect(recordLocationOnboardingDeclined).toHaveBeenCalled();
    });
});

describe('gym step — location granted', () => {
    it('renders the heading, search box and request affordance', async () => {
        render(<OnboardingGymScreen />);
        expect(await screen.findByText('yours.')).toBeTruthy();
        expect(screen.getByPlaceholderText('Search for your gym')).toBeTruthy();
        expect(screen.getByText('Request it')).toBeTruthy();
        // let the nearby-load effect settle so its setState is inside act()
        await screen.findByText('PureGym Shoreditch');
    });

    it('loads nearby gyms from the user location fix, and pays the bonus idempotently', async () => {
        render(<OnboardingGymScreen />);
        expect(await screen.findByText('PureGym Shoreditch')).toBeTruthy();
        expect(screen.getByText('The Gym Aldgate')).toBeTruthy();
        expect(fetchNearbyGyms).toHaveBeenCalledWith(51.5, -0.12, 20);
        // Already granted (reinstall / resumed): the server deduplicates.
        expect(awardBonus).toHaveBeenCalledWith('location_permission');
        expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    });

    it('persists the chosen gym as the home gym and only then lets them claim it', async () => {
        render(<OnboardingGymScreen />);
        const row = await screen.findByText('PureGym Shoreditch');
        expect(screen.getByTestId('gym-continue').props.accessibilityState).toEqual({ disabled: true });

        fireEvent.press(row);
        await waitFor(() => expect(setPreferredGym).toHaveBeenCalledWith('g1'));
        expect(screen.getByTestId('gym-continue').props.accessibilityState).toEqual({ disabled: false });
    });

    it('runs a whole-DB search and shows the results', async () => {
        (searchPartners as jest.Mock).mockResolvedValue([gym({ dbId: 'g9', name: 'Barry’s Bank' })]);
        render(<OnboardingGymScreen />);
        await screen.findByText('PureGym Shoreditch');

        fireEvent.changeText(screen.getByPlaceholderText('Search for your gym'), 'barry');
        await waitFor(() => expect(searchPartners).toHaveBeenCalledWith('barry'));
        expect(await screen.findByText('Barry’s Bank')).toBeTruthy();
    });

    it('submits a gym request from the modal', async () => {
        render(<OnboardingGymScreen />);
        await screen.findByText('PureGym Shoreditch');

        fireEvent.press(screen.getByText('Request it'));
        const nameInput = await screen.findByPlaceholderText('Gym name');
        fireEvent.changeText(nameInput, 'My Local Box');
        fireEvent.changeText(screen.getByPlaceholderText('City or address (optional)'), 'Leeds');
        fireEvent.press(screen.getByText('SEND REQUEST'));

        await waitFor(() =>
            expect(createGymRequest).toHaveBeenCalledWith({ name: 'My Local Box', locationText: 'Leeds' }),
        );
        expect(await screen.findByText('Thanks!')).toBeTruthy();
    });

    it('goes on to the Always step, with a gym or without one', async () => {
        render(<OnboardingGymScreen />);
        fireEvent.press(await screen.findByText('PureGym Shoreditch'));
        await waitFor(() => expect(setPreferredGym).toHaveBeenCalled());
        fireEvent.press(screen.getByText('THIS IS MY GYM'));
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-permission-background'));

        mockRouter.push.mockClear();
        fireEvent.press(screen.getByText('Carry on without a gym'));
        await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-permission-background'));
    });
});
