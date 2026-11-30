/**
 * Your won Series prizes that go in the post (20261130170000):
 * get_my_series_prizes and set_my_series_prize_address. Round results once
 * they're confirmed and announced, and claimed bounties, whose prize an admin
 * left set to "posted".
 */
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { supabase } from '@/lib/supabase';
import { type DeliveryAddress, type DeliveryError, type DeliveryStatus, deliveryErrorKey, ukPostcode } from '@/lib/seriesPrizeDelivery';

export type MyPrize = {
    kind: 'result' | 'bounty';
    id: string;
    /** place, patient_zero, hot_streak … draw, city, or bounty. */
    prize_kind: string;
    place: number;
    prize: string;
    sponsor: string | null;
    image_url: string | null;
    won_at: string;
    round: { slug: string; name: string };
    series: string | null;
    status: DeliveryStatus;
    address: { name: string; line1: string; line2: string | null; city: string; postcode: string; phone: string | null } | null;
    carrier: string | null;
    tracking: string | null;
    posted_at: string | null;
    delivered_at: string | null;
};

export type MyPrizes = {
    prizes: MyPrize[];
    last_address: MyPrize['address'];
};

/** Null on any error, or before the migration is applied. */
export async function fetchMyPrizes(): Promise<MyPrizes | null> {
    const { data, error } = await supabase.rpc('get_my_series_prizes');
    if (error || !data || !Array.isArray((data as MyPrizes).prizes)) return null;
    return data as MyPrizes;
}

export async function saveMyPrizeAddress(
    prize: Pick<MyPrize, 'kind' | 'id'>, a: DeliveryAddress,
): Promise<{ ok: true; status: DeliveryStatus } | { ok: false; error: DeliveryError }> {
    const { data, error } = await supabase.rpc('set_my_series_prize_address', {
        p_kind: prize.kind,
        p_id: prize.id,
        p_name: a.name,
        p_line1: a.line1,
        p_line2: a.line2 || null,
        p_city: a.city,
        p_postcode: ukPostcode(a.postcode) ?? a.postcode,
        p_phone: a.phone || null,
    });
    if (error) return { ok: false, error: deliveryErrorKey(error.message) };
    return { ok: true, status: ((data as { status?: DeliveryStatus } | null)?.status ?? 'address_in') };
}

/**
 * Your prizes while the screen is in view: read on focus and when the app
 * comes back to the front. A failed read keeps what's on screen.
 */
export function useMyPrizes(active?: boolean): { data: MyPrizes | null; loaded: boolean; refresh: () => void } {
    const focused = useIsFocused();
    const on = active ?? focused;
    const [data, setData] = useState<MyPrizes | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [tick, setTick] = useState(0);
    const refresh = useCallback(() => setTick((n) => n + 1), []);
    useEffect(() => {
        if (!on) return undefined;
        let live = true;
        void fetchMyPrizes().then((d) => {
            if (!live) return;
            if (d) setData(d);
            setLoaded(true);
        });
        return () => { live = false; };
    }, [on, tick]);
    useEffect(() => {
        if (!on) return undefined;
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
        return () => sub.remove();
    }, [on, refresh]);
    return { data, loaded, refresh };
}
