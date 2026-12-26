// The rate limit of the Public API (#65 step 7h, decision 9): a token bucket per API key, in Node's memory. A key may
// send 600 requests at once and then 20 a second; one more gets 429 RATE_LIMITED with Retry-After, the seconds until
// the bucket holds a token again. Only valid, enabled keys are counted (check.ts counts after the key and before the
// module). A restart forgets every bucket. No client address is used: none is known here, and behind a proxy
// without ITEMLOGISTICS_PROXY_TRUSTED_PROXIES it could be forged.

export const BURST = 600;
export const PER_SECOND = 20;
/** Above this many buckets the full ones are forgotten before another is added. */
const KEEP = 1_000;

interface Bucket {
    tokens: number;
    at: number;
}

export class RateLimit {
    private readonly buckets = new Map<number, Bucket>();
    private readonly now: () => number;

    /** now: the clock in ms (the tests set it). */
    constructor(now: () => number) {
        this.now = now;
    }

    /** Takes a token for the key: 0 when there was one, else the whole seconds until there is one (at least 1). */
    take(keyId: number): number {
        const at = this.now();
        const bucket = this.buckets.get(keyId) ?? { tokens: BURST, at };
        // A clock that went back gives nothing and takes nothing
        bucket.tokens = Math.min(BURST, bucket.tokens + (Math.max(0, at - bucket.at) * PER_SECOND) / 1000);
        bucket.at = at;
        if (!this.buckets.has(keyId) && this.buckets.size >= KEEP) this.prune();
        this.buckets.set(keyId, bucket);
        if (bucket.tokens >= 1) {
            bucket.tokens -= 1;
            return 0;
        }
        return Math.max(1, Math.ceil((1 - bucket.tokens) / PER_SECOND));
    }

    /** Forgets the buckets that are full again (a full bucket is what a new one starts with), so deleted keys do not stay. */
    prune(): void {
        const at = this.now();
        for (const [id, bucket] of this.buckets)
            if (bucket.tokens + ((at - bucket.at) * PER_SECOND) / 1000 >= BURST) this.buckets.delete(id);
    }
}
