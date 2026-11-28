/**
 * Single source of truth for the onboarding journey order.
 *
 * The order is the November 2026 rethink's: the journey was never too long
 * (2.8 minutes, four in five finish) — what cost members was asking for
 * "Always" location a minute in, before a gym was picked, straight after the
 * first location ask. So the picks come first, location is asked on the gym
 * map it unlocks, and "Always" is asked once there is a gym to ask it about.
 *
 * Seven steps carry progress; the finale is the payoff, not a step. The
 * wearables page left the path (it was where most people quit and 9% connected
 * one) — it is still a screen, reached from the Connect step as a side trip.
 *
 * The member card's gold edge and the top segments both read their position
 * from here, so adding/removing/reordering a step is a one-line change.
 */

export const ONBOARDING_STEPS = [
    '/onboarding-account',
    '/onboarding-profile',
    '/onboarding-activities',
    '/onboarding-gym',
    '/onboarding-permission-background',
    '/onboarding-health',
    '/onboarding-notifications',
] as const;

export type OnboardingRoute = (typeof ONBOARDING_STEPS)[number];

/** Where the journey ends. No dot of its own: every step is behind it. */
export const ONBOARDING_FINALE = '/onboarding-achievement';

/**
 * Where a signed-in member with a complete profile picks onboarding back up:
 * the first step after the profile. Everything from here on re-reads what was
 * already answered (picks, home gym, permissions), so resuming costs taps, not
 * answers.
 */
export const ONBOARDING_RESUME_ROUTE = '/onboarding-activities';

/** Total number of progress dots (= number of steps in the flow). */
export const ONBOARDING_DOT_COUNT = ONBOARDING_STEPS.length;

/** Zero-based position of a step in the flow (its active dot index). */
export function dotIndexFor(route: OnboardingRoute): number {
    return ONBOARDING_STEPS.indexOf(route);
}

/**
 * How much of the member card is built on a given screen, 0–1. The finale is
 * 1; a screen outside the flow (the wearables side trip) reads as the Connect
 * step it was opened from.
 */
export function cardProgressFor(pathname: string): number {
    if (pathname === ONBOARDING_FINALE) return 1;
    const route = pathname === '/onboarding-wearables' ? '/onboarding-health' : pathname;
    const i = (ONBOARDING_STEPS as readonly string[]).indexOf(route);
    return i < 0 ? 0 : i / ONBOARDING_STEPS.length;
}

/**
 * After the gym step. "Always" can only be asked of someone who has, or can
 * still be asked for, location at all — a member who refused it outright on
 * the map goes straight to Connect rather than to a page about a switch they
 * cannot flip. Someone who searched by name without answering is still asked:
 * the Auto check-in step asks for both.
 */
export function routeAfterGym(
    foreground: { granted: boolean; canAskAgain: boolean },
): '/onboarding-permission-background' | '/onboarding-health' {
    return foreground.granted || foreground.canAskAgain
        ? '/onboarding-permission-background'
        : '/onboarding-health';
}

/** The route the linear "continue" path advances to; the finale after the last step. */
export function nextRoute(route: OnboardingRoute | typeof ONBOARDING_FINALE): OnboardingRoute | typeof ONBOARDING_FINALE | null {
    if (route === ONBOARDING_FINALE) return null;
    const i = ONBOARDING_STEPS.indexOf(route);
    if (i < 0) return null;
    return i === ONBOARDING_STEPS.length - 1 ? ONBOARDING_FINALE : ONBOARDING_STEPS[i + 1];
}
