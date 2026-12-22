// The open challenges of Let's Encrypt (#65 step 12, PR 12e).

/** The answer to GET /.well-known/acme-challenge/{token} while an order is open, else null. Asked before every other step. */
export function challengeAnswer(_path: string): string | null {
    return null;
}
