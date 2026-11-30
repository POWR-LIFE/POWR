/**
 * The address form's rules for a won Series prize (20261130170000). They match
 * the server's _series_clean_address, which answers with the same keys.
 */
import {
    addressError, BLANK_ADDRESS, deliveryErrorKey, errorField, pickPrize, ukPostcode,
} from '@/lib/seriesPrizeDelivery';

const good = { name: 'Win One', line1: '1 High St', line2: '', city: 'London', postcode: 'SW1A 1AA', phone: '' };

describe('ukPostcode', () => {
    it('tidies the UK shapes', () => {
        expect(ukPostcode(' sw1a1aa ')).toBe('SW1A 1AA');
        expect(ukPostcode('m1 1ae')).toBe('M1 1AE');
        expect(ukPostcode('EC1A 1BB')).toBe('EC1A 1BB');
        expect(ukPostcode('b338th')).toBe('B33 8TH');
        expect(ukPostcode('DN55 1PT')).toBe('DN55 1PT');
    });

    it('refuses what is not one', () => {
        for (const bad of ['', '12345', 'SW1A', 'SW1A 1AAA', '75008', null, undefined]) expect(ukPostcode(bad)).toBeNull();
    });
});

describe('addressError', () => {
    it('passes a full UK address, phone optional', () => {
        expect(addressError(good)).toBeNull();
        expect(addressError({ ...good, phone: '+44 7700 900123' })).toBeNull();
        expect(addressError({ ...good, phone: '(020) 7946 0958' })).toBeNull();
    });

    it('names the first thing wrong, in the form order', () => {
        expect(addressError(BLANK_ADDRESS)).toBe('missing_name');
        expect(addressError({ ...good, name: 'A' })).toBe('missing_name');
        expect(addressError({ ...good, line1: '   ' })).toBe('missing_line1');
        expect(addressError({ ...good, line2: 'x'.repeat(101) })).toBe('long_line2');
        expect(addressError({ ...good, city: '' })).toBe('missing_city');
        expect(addressError({ ...good, postcode: '75008' })).toBe('bad_postcode');
        expect(addressError({ ...good, phone: 'call me' })).toBe('bad_phone');
        expect(addressError({ ...good, phone: '12-34' })).toBe('bad_phone');
    });

    it('points each error at its field', () => {
        expect(errorField('bad_postcode')).toBe('postcode');
        expect(errorField('missing_name')).toBe('name');
        expect(errorField('already_posted')).toBeNull();
        expect(errorField(null)).toBeNull();
    });
});

describe('deliveryErrorKey', () => {
    it('reads the server key back, anything else is "failed"', () => {
        expect(deliveryErrorKey('bad_postcode')).toBe('bad_postcode');
        expect(deliveryErrorKey('already_posted')).toBe('already_posted');
        expect(deliveryErrorKey('permission denied for function')).toBe('failed');
        expect(deliveryErrorKey(undefined)).toBe('failed');
    });
});

describe('pickPrize', () => {
    const p = (id: string, status: 'owed' | 'address_in' | 'posted' | 'delivered' | 'not_needed') => ({ kind: 'result', id, status });
    const list = [p('a', 'delivered'), p('b', 'posted'), p('c', 'address_in'), p('d', 'owed')];

    it('opens on the one asked for', () => expect(pickPrize(list, 'result', 'b')?.id).toBe('b'));
    it('else the first still waiting for an address', () => expect(pickPrize(list)?.id).toBe('d'));
    it('else the first with an address in, then on its way, then the newest', () => {
        expect(pickPrize(list.slice(0, 3))?.id).toBe('c');
        expect(pickPrize(list.slice(0, 2))?.id).toBe('b');
        expect(pickPrize(list.slice(0, 1))?.id).toBe('a');
        expect(pickPrize([])).toBeNull();
    });
    it('ignores an id of the wrong kind', () => expect(pickPrize(list, 'bounty', 'b')?.id).toBe('d'));
});
