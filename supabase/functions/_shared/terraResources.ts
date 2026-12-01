// Which Terra data types each provider can actually serve.
//
// Terra answers a request for a data type the connection doesn't support with
// a 404 ("this connection does not support the requested data type"). Strava
// only exposes workouts, so terra-poll's every-cycle `daily` request and its
// stale-gated `sleep` request 404'd for every Strava connection on every run,
// burying real failures in the function logs. Filter before asking.
//
// Providers not listed here are asked for everything, as before.
//
// Pure helper — Jest-tested from __tests__/terraResources.test.ts.

const UNSUPPORTED_BY_PROVIDER: Record<string, readonly string[]> = {
  STRAVA: ['daily', 'sleep', 'body'],
};

/** `resources` minus the ones `provider` can't serve. Order is preserved. */
export function terraResourcesFor(provider: string | null | undefined, resources: readonly string[]): string[] {
  const unsupported = UNSUPPORTED_BY_PROVIDER[(provider ?? '').toUpperCase()] ?? [];
  return resources.filter((r) => !unsupported.includes(r));
}
