/**
 * The onboarding journey order — lib/onboarding/flow.ts.
 *
 * The order is the November 2026 rethink's. The journey was never too long
 * (2.8 minutes, four in five finished); what cost members was the ask for
 * "Always" location, made a minute in, before a gym was picked, straight after
 * the first location ask. These tests pin the three things that fix: the picks
 * come first, location is asked on the gym step, and Always is asked after it.
 */

import {
    ONBOARDING_DOT_COUNT,
    ONBOARDING_FINALE,
    ONBOARDING_RESUME_ROUTE,
    ONBOARDING_STEPS,
    cardProgressFor,
    dotIndexFor,
    nextRoute,
    routeAfterGym,
} from '@/lib/onboarding/flow';

describe('onboarding flow order', () => {
    it('is the seven-step sequence, account → alerts, with the finale after it', () => {
        expect(ONBOARDING_STEPS).toEqual([
            '/onboarding-account',
            '/onboarding-profile',
            '/onboarding-activities',
            '/onboarding-gym',
            '/onboarding-permission-background',
            '/onboarding-health',
            '/onboarding-notifications',
        ]);
        expect(ONBOARDING_FINALE).toBe('/onboarding-achievement');
    });

    it('asks for the picks before any permission', () => {
        expect(dotIndexFor('/onboarding-profile')).toBe(dotIndexFor('/onboarding-account') + 1);
        expect(dotIndexFor('/onboarding-activities')).toBe(dotIndexFor('/onboarding-profile') + 1);
        expect(dotIndexFor('/onboarding-activities')).toBeLessThan(dotIndexFor('/onboarding-gym'));
    });

    it('asks for "Always" only once there is a gym to ask it about', () => {
        // The gym step is where location is asked (on the map it unlocks), so
        // the two location asks are no longer back to back on pages of their own.
        expect(dotIndexFor('/onboarding-permission-background')).toBe(dotIndexFor('/onboarding-gym') + 1);
        expect(ONBOARDING_STEPS as readonly string[]).not.toContain('/onboarding-permission');
    });

    it('keeps wearables off the path — they are a side trip from the Connect step', () => {
        expect(ONBOARDING_STEPS as readonly string[]).not.toContain('/onboarding-wearables');
        expect(nextRoute('/onboarding-permission-background')).toBe('/onboarding-health');
    });

    it('has no duplicate routes', () => {
        expect(new Set(ONBOARDING_STEPS).size).toBe(ONBOARDING_STEPS.length);
    });

    it('has one progress dot per step, and the finale has none', () => {
        expect(ONBOARDING_DOT_COUNT).toBe(ONBOARDING_STEPS.length);
        expect(ONBOARDING_DOT_COUNT).toBe(7);
        expect(ONBOARDING_STEPS as readonly string[]).not.toContain(ONBOARDING_FINALE);
    });

    it('resumes at the first step after the profile', () => {
        expect(ONBOARDING_RESUME_ROUTE).toBe(ONBOARDING_STEPS[dotIndexFor('/onboarding-profile') + 1]);
    });
});

describe('dotIndexFor', () => {
    it('returns each step\'s contiguous zero-based position', () => {
        ONBOARDING_STEPS.forEach((route, i) => {
            expect(dotIndexFor(route)).toBe(i);
        });
    });

    it('keeps every dot index inside the dot count', () => {
        ONBOARDING_STEPS.forEach(route => {
            const idx = dotIndexFor(route);
            expect(idx).toBeGreaterThanOrEqual(0);
            expect(idx).toBeLessThan(ONBOARDING_DOT_COUNT);
        });
    });
});

describe('nextRoute', () => {
    it('advances each step to the following one', () => {
        expect(nextRoute('/onboarding-account')).toBe('/onboarding-profile');
        expect(nextRoute('/onboarding-profile')).toBe('/onboarding-activities');
        expect(nextRoute('/onboarding-activities')).toBe('/onboarding-gym');
        expect(nextRoute('/onboarding-gym')).toBe('/onboarding-permission-background');
        expect(nextRoute('/onboarding-health')).toBe('/onboarding-notifications');
    });

    it('chains all the way through the flow, ends on the finale, then stops', () => {
        const visited: string[] = [];
        let route: ReturnType<typeof nextRoute> = ONBOARDING_STEPS[0];
        while (route) {
            visited.push(route);
            route = nextRoute(route);
        }
        expect(visited).toEqual([...ONBOARDING_STEPS, ONBOARDING_FINALE]);
    });

    it('returns null at the finale', () => {
        expect(nextRoute('/onboarding-achievement')).toBeNull();
    });
});

describe('routeAfterGym', () => {
    it('goes on to the Always ask when location is granted', () => {
        expect(routeAfterGym({ granted: true, canAskAgain: true })).toBe('/onboarding-permission-background');
        // iOS reports canAskAgain false once it has been answered — granted wins.
        expect(routeAfterGym({ granted: true, canAskAgain: false })).toBe('/onboarding-permission-background');
    });

    it('still asks someone who searched by name and was never prompted', () => {
        expect(routeAfterGym({ granted: false, canAskAgain: true })).toBe('/onboarding-permission-background');
    });

    it('skips the Always ask for someone who refused location outright', () => {
        // Nothing on that page could be switched on: straight to Connect.
        expect(routeAfterGym({ granted: false, canAskAgain: false })).toBe('/onboarding-health');
    });
});

describe('cardProgressFor', () => {
    it('builds the card a seventh at a time and completes it on the finale', () => {
        expect(cardProgressFor('/onboarding-account')).toBe(0);
        expect(cardProgressFor('/onboarding-profile')).toBeCloseTo(1 / 7);
        expect(cardProgressFor('/onboarding-notifications')).toBeCloseTo(6 / 7);
        expect(cardProgressFor('/onboarding-achievement')).toBe(1);
    });

    it('never goes backwards along the flow', () => {
        const values = [...ONBOARDING_STEPS, ONBOARDING_FINALE].map(cardProgressFor);
        for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThan(values[i - 1]);
    });

    it('reads the wearables side trip as the Connect step it was opened from', () => {
        expect(cardProgressFor('/onboarding-wearables')).toBe(cardProgressFor('/onboarding-health'));
    });

    it('is zero for a screen that is not part of onboarding', () => {
        expect(cardProgressFor('/(tabs)')).toBe(0);
    });
});
