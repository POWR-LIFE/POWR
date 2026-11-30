/**
 * Getting a won Series prize to the winner's door (20261130170000): the rules
 * the address form checks before it sends anything. The server checks the same
 * ones again (_series_clean_address) and answers with the same keys, so the
 * form says the same thing whichever side caught it. UK only.
 */

export type DeliveryStatus = 'owed' | 'address_in' | 'posted' | 'delivered' | 'not_needed';

export type DeliveryAddress = {
    name: string;
    line1: string;
    line2: string;
    city: string;
    postcode: string;
    phone: string;
};

/** What the server and the form can say is wrong. Each is `series:delivery.errors.<key>`. */
export const DELIVERY_ERRORS = [
    'missing_name', 'missing_line1', 'long_line2', 'missing_city', 'bad_postcode', 'bad_phone',
    'not_yours', 'already_posted', 'not_needed', 'failed',
] as const;
export type DeliveryError = (typeof DELIVERY_ERRORS)[number];

export const BLANK_ADDRESS: DeliveryAddress = { name: '', line1: '', line2: '', city: '', postcode: '', phone: '' };

const squash = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');

/** A UK postcode tidied ("sw1a1aa" → "SW1A 1AA"), or null when it isn't one. */
export function ukPostcode(raw: string | null | undefined): string | null {
    const v = (raw ?? '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(v)) return null;
    return `${v.slice(0, -3)} ${v.slice(-3)}`;
}

/** The first thing wrong with the address, in the form's order, or null when it will do. */
export function addressError(a: DeliveryAddress): DeliveryError | null {
    const name = squash(a.name);
    if (name.length < 2 || name.length > 100) return 'missing_name';
    const line1 = squash(a.line1);
    if (!line1 || line1.length > 100) return 'missing_line1';
    if (squash(a.line2).length > 100) return 'long_line2';
    const city = squash(a.city);
    if (!city || city.length > 60) return 'missing_city';
    if (!ukPostcode(a.postcode)) return 'bad_postcode';
    const phone = squash(a.phone);
    if (phone && (!/^\+?[0-9 ()-]{7,20}$/.test(phone) || phone.replace(/[^0-9]/g, '').length < 7)) return 'bad_phone';
    return null;
}

/** Which field an error belongs to, so the form can mark it. */
export function errorField(e: DeliveryError | null): keyof DeliveryAddress | null {
    switch (e) {
        case 'missing_name': return 'name';
        case 'missing_line1': return 'line1';
        case 'long_line2': return 'line2';
        case 'missing_city': return 'city';
        case 'bad_postcode': return 'postcode';
        case 'bad_phone': return 'phone';
        default: return null;
    }
}

/** A server error's message turned back into a key; anything unknown is 'failed'. */
export function deliveryErrorKey(message: string | null | undefined): DeliveryError {
    const m = (message ?? '').trim();
    return (DELIVERY_ERRORS as readonly string[]).includes(m) ? m as DeliveryError : 'failed';
}

/** Statuses the League card still shows: the prize hasn't reached you yet. */
export const OPEN_STATUSES: readonly DeliveryStatus[] = ['owed', 'address_in', 'posted'];

/**
 * Which win the form opens on: the one asked for, else the first still
 * waiting for an address, else the first still on its way, else the newest.
 */
export function pickPrize<T extends { kind: string; id: string; status: DeliveryStatus }>(
    prizes: readonly T[], kind?: string | null, id?: string | null,
): T | null {
    return prizes.find((p) => p.kind === kind && p.id === id)
        ?? prizes.find((p) => p.status === 'owed')
        ?? prizes.find((p) => p.status === 'address_in')
        ?? prizes.find((p) => p.status === 'posted')
        ?? prizes[0]
        ?? null;
}
