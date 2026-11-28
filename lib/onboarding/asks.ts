import { trackEvent } from '@/lib/analytics';

/**
 * One event per moment of each permission ask in onboarding, so every step's
 * rate can be read straight off the funnel: how many saw the ask, how many
 * tapped through to the system prompt, and what they answered.
 *
 * Until now only the outcome was visible (the permission each phone reports),
 * which is how "33 of 74 leave without Always" could be counted but not
 * explained — nothing said whether they never tapped, or tapped and refused.
 */

export type OnboardingAsk = 'location' | 'always' | 'health' | 'alerts';

export type AskStage =
    /** The ask was on screen. */
    | 'shown'
    /** They pressed our button — the system prompt (or Settings) is next. */
    | 'tapped'
    /** The system answered. `answer` says how. */
    | 'answered'
    /** They chose "ask me at the gym" — the prompt was not spent. */
    | 'deferred'
    /** They left the step without granting. */
    | 'skipped';

export function logAsk(ask: OnboardingAsk, stage: AskStage, props?: Record<string, unknown>): void {
    try {
        trackEvent('onboarding_ask', { ask, stage, ...props });
    } catch {
        // Analytics must never be the reason a permission step breaks.
    }
}
