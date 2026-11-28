import { getSessionUser, supabase } from '@/lib/supabase';
import { buildGymRequestPayload, type GymRequestInput } from '@/lib/onboarding/gym';

/**
 * Creates a "please add my gym" request tied to the current user. Admins triage
 * these (status pending → added/rejected) alongside partner management. The row
 * is intentionally lightweight — just enough to find and add the gym.
 */
export async function createGymRequest(input: GymRequestInput): Promise<{ error: string | null }> {
    const user = await getSessionUser();
    if (!user) return { error: 'Not authenticated' };

    const built = buildGymRequestPayload(input, user.id);
    if (!built.row) return { error: built.error };

    const { error } = await supabase.from('gym_requests').insert(built.row);
    return { error: error?.message ?? null };
}

/**
 * How many venues are on the map — the number the gym step leads with before
 * location is granted ("8,008 gyms on the map"). Null when it cannot be read,
 * and the screen then says nothing rather than something made up.
 */
export async function countGymsOnMap(): Promise<number | null> {
    try {
        const { count, error } = await supabase
            .from('partners')
            .select('id', { count: 'exact', head: true })
            .eq('active', true);
        if (error || typeof count !== 'number' || count <= 0) return null;
        return count;
    } catch {
        return null;
    }
}
