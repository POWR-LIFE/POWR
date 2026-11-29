/**
 * _shared/expoPush — a batch Expo's edge refuses is tried again.
 *
 * 2026-11-29 07:00 and 08:00 UTC: Expo answered six batches with plain-text
 * proxy errors ("no healthy upstream"). The sender parsed that as JSON, threw,
 * and dropped the batch with no second attempt.
 */
import { deliverExpoMessages } from '../supabase/functions/_shared/expoPush';

const admin = {
    from: () => ({ delete: () => ({ in: async () => ({ error: null }) }) }),
};
const messages = [{ to: 'ExponentPushToken[a]', title: 'Hi', body: 'There' }];

function reply(status: number, body: string) {
    return { ok: status < 400, status, text: async () => body };
}
const ticketError = () => reply(200, JSON.stringify({ data: [{ status: 'error', message: 'x' }] }));
const okQueued = () => reply(200, JSON.stringify({ data: [{ status: 'ok' }] }));

describe('deliverExpoMessages', () => {
    let fetchMock: jest.Mock;
    beforeEach(() => {
        jest.useFakeTimers();
        fetchMock = jest.fn();
        (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    async function deliver() {
        const p = deliverExpoMessages(admin, messages);
        await jest.runAllTimersAsync();
        return p;
    }

    it('retries a 503 from Expo and delivers on the next attempt', async () => {
        fetchMock
            .mockResolvedValueOnce(reply(503, 'no healthy upstream'))
            .mockResolvedValueOnce(okQueued());

        expect(await deliver()).toMatchObject({ sent: 1, queued: 1, failed: 0 });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('gives up after three refusals and counts the batch failed', async () => {
        fetchMock.mockResolvedValue(reply(503, 'upstream connect error'));

        expect(await deliver()).toMatchObject({ queued: 0, failed: 1 });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('does not retry a request that threw: Expo may have accepted it', async () => {
        fetchMock.mockRejectedValue(new Error('connection reset'));

        expect(await deliver()).toMatchObject({ queued: 0, failed: 1 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not retry a ticket error: that is Expo answering', async () => {
        fetchMock.mockResolvedValueOnce(ticketError());

        expect(await deliver()).toMatchObject({ queued: 0, failed: 1 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
