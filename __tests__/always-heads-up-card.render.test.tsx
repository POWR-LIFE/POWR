/**
 * Render tests for Home's "Always" card (components/home/AlwaysHeadsUpCard.tsx):
 * the heads-up in the week after granting Always, the fix when it is then
 * lost, and nothing at all otherwise.
 */

import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

// The suite shares its workers with ~230 others; the default 1 s wait for a
// first render is a wall-clock budget and has been starved into a false failure.
configure({ asyncUtilTimeout: 5000 });

jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');
    return { Ionicons: (props: any) => React.createElement(Text, null, props.name) };
});
jest.mock('@/components/PermissionFixScreen', () => {
    const React = require('react');
    const { Text } = require('react-native');
    return { __esModule: true, default: ({ kind }: { kind: string | null }) => (kind ? React.createElement(Text, null, `fix:${kind}`) : null) };
});
jest.mock('@/lib/analytics', () => ({ trackEvent: jest.fn() }));
jest.mock('@/lib/api/user', () => ({
    fetchProfile: jest.fn().mockResolvedValue({ preferred_gym_id: 'g1' }),
    fetchGymName: jest.fn().mockResolvedValue({ name: 'Northpoint Strength', address: null }),
}));
const mockWhileUsingOnly = jest.fn();
let mockState: { alwaysGrantedAt: number | null; headsUpDismissedAt: number | null } = { alwaysGrantedAt: null, headsUpDismissedAt: null };
const mockDismissed = jest.fn().mockResolvedValue(undefined);
jest.mock('@/lib/locationPrompt', () => {
    const actual = jest.requireActual('@/lib/locationPrompt');
    return {
        ...actual,
        getLocationPromptState: jest.fn(async () => ({ ...actual.DEFAULT_LOCATION_PROMPT_STATE, ...mockState })),
        isWhileUsingOnly: () => mockWhileUsingOnly(),
        recordHeadsUpDismissed: () => mockDismissed(),
    };
});
jest.mock('expo-location', () => ({}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

import { AlwaysHeadsUpCard } from '@/components/home/AlwaysHeadsUpCard';

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
    jest.clearAllMocks();
    mockState = { alwaysGrantedAt: null, headsUpDismissedAt: null };
    mockWhileUsingOnly.mockResolvedValue(false);
});

describe('AlwaysHeadsUpCard', () => {
    it('renders nothing for someone who has not granted Always since it shipped', async () => {
        render(<AlwaysHeadsUpCard />);
        await waitFor(() => expect(screen.toJSON()).toBeNull());
        // …and does not even read the permission to find that out.
        expect(mockWhileUsingOnly).not.toHaveBeenCalled();
    });

    it('warns, by gym name, that iPhone will ask again — with the button to press', async () => {
        mockState = { alwaysGrantedAt: Date.now() - DAY, headsUpDismissedAt: null };
        render(<AlwaysHeadsUpCard />);
        expect(await screen.findByText('iPhone will ask about location this week.')).toBeTruthy();
        expect(await screen.findByText('Pick Always Allow and Northpoint Strength keeps counting from your pocket.')).toBeTruthy();
        expect(screen.getByText('Always Allow')).toBeTruthy();
    });

    it('can be closed, and stays closed', async () => {
        mockState = { alwaysGrantedAt: Date.now() - DAY, headsUpDismissedAt: null };
        render(<AlwaysHeadsUpCard />);
        await screen.findByText('iPhone will ask about location this week.');
        fireEvent.press(screen.getByLabelText('Dismiss'));
        await waitFor(() => expect(screen.queryByText('iPhone will ask about location this week.')).toBeNull());
        expect(mockDismissed).toHaveBeenCalled();
    });

    it('is gone after the week', async () => {
        mockState = { alwaysGrantedAt: Date.now() - 8 * DAY, headsUpDismissedAt: null };
        render(<AlwaysHeadsUpCard />);
        await waitFor(() => expect(mockWhileUsingOnly).toHaveBeenCalled());
        expect(screen.queryByText('iPhone will ask about location this week.')).toBeNull();
    });

    it('offers the fix in the same slot when Always is lost', async () => {
        mockState = { alwaysGrantedAt: Date.now() - 3 * DAY, headsUpDismissedAt: null };
        mockWhileUsingOnly.mockResolvedValue(true);
        render(<AlwaysHeadsUpCard />);
        expect(await screen.findByText('Auto check-in is off')).toBeTruthy();
        expect(await screen.findByText(/Visits to Northpoint Strength with POWR closed earn nothing/)).toBeTruthy();

        fireEvent.press(screen.getByText('TURN IT BACK ON'));
        expect(screen.getByText('fix:location-background')).toBeTruthy();
    });
});
