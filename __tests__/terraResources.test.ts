/**
 * terra-poll and terra-webhook's backfill only ask Terra for data types the
 * provider can serve — Strava has workouts only, and asking it for daily/sleep
 * 404s on every poll cycle.
 */
import { terraResourcesFor } from '@/supabase/functions/_shared/terraResources';

describe('terraResourcesFor', () => {
  it('drops daily and sleep for Strava, keeps activity', () => {
    expect(terraResourcesFor('STRAVA', ['sleep', 'activity', 'daily'])).toEqual(['activity']);
  });

  it('matches the provider case-insensitively', () => {
    expect(terraResourcesFor('strava', ['daily'])).toEqual([]);
  });

  it('leaves other providers untouched, in order', () => {
    expect(terraResourcesFor('WHOOP', ['sleep', 'activity', 'daily'])).toEqual(['sleep', 'activity', 'daily']);
    expect(terraResourcesFor('ZEPP', ['daily'])).toEqual(['daily']);
  });

  it('treats a missing provider as unrestricted', () => {
    expect(terraResourcesFor(undefined, ['daily'])).toEqual(['daily']);
    expect(terraResourcesFor(null, ['sleep'])).toEqual(['sleep']);
  });
});
