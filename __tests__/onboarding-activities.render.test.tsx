/**
 * Render tests for the onboarding Move step: eight tiles, nothing ticked for
 * the member (Gym included), up to three picks, and everyone goes on to the
 * gym map whatever they picked.
 */
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });
import { Animated } from 'react-native';

// RN's Easing is unreliable under jest in this repo — neutralise the composers;
// these tests assert content and wiring, not motion.
const noopAnimation = { start: jest.fn((cb?: () => void) => cb?.()), stop: jest.fn(), reset: jest.fn() } as any;
beforeAll(() => {
    jest.spyOn(Animated, 'timing').mockReturnValue(noopAnimation);
    jest.spyOn(Animated, 'sequence').mockReturnValue(noopAnimation);
});

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => {
    const { Text } = require('react-native');
    return { Ionicons: () => <Text>icon</Text>, MaterialCommunityIcons: () => <Text>icon</Text> };
});
jest.mock('@/hooks/useHealthProviders', () => ({ useHealthProviders: () => ({ rows: [] }) }));
let mockSavedSelections: unknown = undefined;
jest.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1', user_metadata: { activity_selections: mockSavedSelections } } } }),
}));
jest.mock('@/lib/api/user', () => ({ updateActivitySelections: jest.fn().mockResolvedValue({ error: null }) }));
jest.mock('@/lib/api/points', () => ({ awardBonus: jest.fn().mockResolvedValue({ earned: 0 }) }));

let mockSessionRows: { type: string }[] = [];
jest.mock('@/lib/supabase', () => {
    const chain: any = {};
    for (const m of ['from', 'select', 'eq', 'neq', 'gte', 'limit']) chain[m] = jest.fn(() => chain);
    chain.then = (resolve: any) => Promise.resolve({ data: mockSessionRows, error: null }).then(resolve);
    return { supabase: chain };
});

import { updateActivitySelections } from '@/lib/api/user';
import OnboardingActivitiesScreen from '@/app/(onboarding)/onboarding-activities';

const pressTile = (slug: string) => fireEvent.press(screen.getByTestId(`move-${slug}`));
const saved = () => (updateActivitySelections as jest.Mock).mock.calls[0][0].map((s: any) => s.slug);

beforeEach(() => { jest.clearAllMocks(); mockSessionRows = []; mockSavedSelections = undefined; });

describe('onboarding Move step', () => {
    it('starts with nothing ticked — Gym included — and cannot continue yet', async () => {
        render(<OnboardingActivitiesScreen />);
        expect(await screen.findByText('Pick at least one activity')).toBeTruthy();
        expect(screen.getByTestId('move-gym').props.accessibilityState).toEqual({ checked: false });
        fireEvent.press(screen.getByText('CONTINUE'));
        expect(mockRouter.push).not.toHaveBeenCalled();
        expect(updateActivitySelections).not.toHaveBeenCalled();
    });

    it('shows eight tiles with Gym first, not a wall of chips', async () => {
        render(<OnboardingActivitiesScreen />);
        await screen.findByText('Pick at least one activity');
        for (const slug of ['gym', 'running', 'walking', 'cycling', 'hiit', 'yoga', 'swimming', 'football']) {
            expect(screen.getByTestId(`move-${slug}`)).toBeTruthy();
        }
        expect(screen.queryByTestId('move-padel')).toBeNull();
    });

    it('saves the picks and goes on to the gym map', async () => {
        render(<OnboardingActivitiesScreen />);
        await screen.findByText('Pick at least one activity');
        pressTile('gym');
        pressTile('running');
        expect(screen.getByText(/Room for 1 more/)).toBeTruthy();
        fireEvent.press(screen.getByText('CONTINUE'));
        await waitFor(() => expect(updateActivitySelections).toHaveBeenCalled());
        expect(saved()).toEqual(['gym', 'running']);
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-gym');
    });

    it('sends a member who did not pick Gym to the gym map too', async () => {
        // They can carry on from there without choosing one — the map is also
        // where location is asked, so nobody skips it.
        render(<OnboardingActivitiesScreen />);
        await screen.findByText('Pick at least one activity');
        pressTile('running');
        pressTile('walking');
        fireEvent.press(screen.getByText('CONTINUE'));
        await waitFor(() => expect(updateActivitySelections).toHaveBeenCalled());
        expect(saved()).toEqual(['running', 'walking']);
        expect(mockRouter.push).toHaveBeenCalledWith('/onboarding-gym');
    });

    it('stops at three and says how to swap', async () => {
        render(<OnboardingActivitiesScreen />);
        await screen.findByText('Pick at least one activity');
        pressTile('gym'); pressTile('running'); pressTile('yoga');
        pressTile('cycling');
        expect(screen.getByText(/Tap one off to swap/)).toBeTruthy();
        expect(screen.getByTestId('move-cycling').props.accessibilityState).toEqual({ checked: false });
        // Tapping one off makes room again.
        pressTile('yoga');
        pressTile('cycling');
        expect(screen.getByTestId('move-cycling').props.accessibilityState).toEqual({ checked: true });
    });

    it('finds the rest of the catalog through search, and keeps that pick on screen after', async () => {
        render(<OnboardingActivitiesScreen />);
        await screen.findByText('Pick at least one activity');
        fireEvent.changeText(screen.getByPlaceholderText(/padel, boxing, zumba/i), 'padel');
        pressTile('padel');
        fireEvent.changeText(screen.getByPlaceholderText(/padel, boxing, zumba/i), '');
        expect(screen.getByTestId('move-padel').props.accessibilityState).toEqual({ checked: true });
    });

    it('pre-ticks what a connected watch has already recorded, and adds nothing of its own', async () => {
        mockSessionRows = [{ type: 'cycling' }, { type: 'cycling' }, { type: 'running' }, { type: 'sleep' }];
        render(<OnboardingActivitiesScreen />);
        await waitFor(() => expect(screen.getByTestId('move-cycling').props.accessibilityState).toEqual({ checked: true }));
        fireEvent.press(screen.getByText('CONTINUE'));
        await waitFor(() => expect(updateActivitySelections).toHaveBeenCalled());
        expect(saved()).toEqual(['cycling', 'running']);
    });

    it('gives a member resuming onboarding their saved picks back', async () => {
        mockSavedSelections = [{ slug: 'gym', label: 'Gym', bucket: 'gym' }, { slug: 'yoga', label: 'Yoga', bucket: 'yoga' }];
        mockSessionRows = [{ type: 'cycling' }];
        render(<OnboardingActivitiesScreen />);
        await waitFor(() => expect(screen.getByTestId('move-yoga').props.accessibilityState).toEqual({ checked: true }));
        // What they chose wins over what a watch saw.
        expect(screen.getByTestId('move-cycling').props.accessibilityState).toEqual({ checked: false });
    });
});
