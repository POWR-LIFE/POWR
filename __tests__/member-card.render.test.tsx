/**
 * Render tests for the member card (components/onboarding/MemberCard.tsx):
 * what is on its face for a given state. Motion is switched off (`still`), so
 * these read the end state the animations arrive at.
 */

import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';

jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');
    const Icon = (props: any) => React.createElement(Text, null, `icon:${props.name}`);
    return { Ionicons: Icon, MaterialCommunityIcons: Icon };
});
jest.mock('expo-linear-gradient', () => {
    const React = require('react');
    const { View } = require('react-native');
    return { LinearGradient: (props: any) => React.createElement(View, props) };
});

import MemberCard from '@/components/onboarding/MemberCard';
import { EMPTY_CARD, type CardState } from '@/lib/onboarding/card';

const card = (state: Partial<CardState>, progress = 0.5) =>
    render(<MemberCard state={{ ...EMPTY_CARD, created: true, ...state }} progress={progress} width={342} still />);

describe('MemberCard', () => {
    it('writes the name and handle on, with a placeholder until there is one', () => {
        card({});
        expect(screen.getByText('Your name')).toBeTruthy();
        expect(screen.getByText('@username')).toBeTruthy();

        screen.unmount();
        card({ name: 'Maya Brooks', handle: 'mayabrooks' });
        expect(screen.getByText('Maya Brooks')).toBeTruthy();
        expect(screen.getAllByText('@mayabrooks').length).toBeGreaterThan(0);
    });

    it('shows the balance it was given', () => {
        card({ balance: 159 });
        expect(screen.getByText('159')).toBeTruthy();
    });

    it('lights one ring per pick', () => {
        card({ moves: [{ slug: 'gym', label: 'Gym', bucket: 'gym' }, { slug: 'running', label: 'Running', bucket: 'running' }] });
        expect(screen.getByText('icon:barbell')).toBeTruthy();
        expect(screen.getByText('icon:run')).toBeTruthy();
    });

    it('names the home gym once one is chosen', () => {
        card({});
        expect(screen.queryByText('NORTHPOINT STRENGTH')).toBeNull();
        screen.unmount();
        card({ gymName: 'Northpoint Strength' });
        expect(screen.getByText('NORTHPOINT STRENGTH')).toBeTruthy();
    });

    it('makes auto check-in its one main state, in plain words', () => {
        card({ location: 'on', auto: 'on' });
        expect(screen.getByText('AUTO CHECK-IN ON')).toBeTruthy();

        screen.unmount();
        card({ location: 'on', auto: 'later' });
        expect(screen.getByText('ASKS AT THE GYM')).toBeTruthy();

        screen.unmount();
        card({ location: 'on', auto: 'off' });
        expect(screen.getByText('ONLY WITH POWR OPEN')).toBeTruthy();

        screen.unmount();
        card({ location: 'off' });
        expect(screen.getByText('LOCATION OFF')).toBeTruthy();
    });

    it('says nothing about auto check-in before it has been asked', () => {
        card({ location: 'on', auto: null });
        for (const label of ['AUTO CHECK-IN ON', 'ASKS AT THE GYM', 'ONLY WITH POWR OPEN', 'LOCATION OFF']) {
            expect(screen.queryByText(label)).toBeNull();
        }
    });

    it('shows the streak only once there is one', () => {
        card({});
        expect(screen.queryByText(/DAY STREAK/)).toBeNull();
        screen.unmount();
        card({ streak: 7 });
        expect(screen.getByText('7 DAY STREAK')).toBeTruthy();
    });

    it('carries the recap on its back, in words', () => {
        card({ gymName: 'Northpoint Strength', location: 'on', auto: 'on', health: 'on', alerts: 'off', wearable: 'Garmin',
               moves: [{ slug: 'gym', label: 'Gym', bucket: 'gym' }] });
        expect(screen.getByText('HOME GYM')).toBeTruthy();
        expect(screen.getByText('Northpoint Strength')).toBeTruthy();
        // Under its own "AUTO CHECK-IN" label the state is just "On".
        expect(screen.getByText('AUTO CHECK-IN')).toBeTruthy();
        expect(screen.getAllByText('On').length).toBe(2); // auto check-in and health
        expect(screen.getByText('Off')).toBeTruthy();     // alerts
        expect(screen.getByText('Garmin')).toBeTruthy();
        expect(screen.getByText('WHAT YOU SWITCHED ON')).toBeTruthy();
    });

    it('can be turned over, and describes itself to a screen reader', () => {
        card({ name: 'Maya Brooks', balance: 40 });
        const button = screen.getByRole('button');
        expect(button.props.accessibilityLabel).toContain('Maya Brooks');
        expect(button.props.accessibilityLabel).toContain('40 POWR');
        fireEvent.press(button); // does not throw
    });
});
