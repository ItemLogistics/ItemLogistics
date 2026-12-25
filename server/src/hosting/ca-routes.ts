// GET /ca.crt and /ca.pem (#103): the certificate a device needs once to trust this server (ca-file.ts), as DER and as PEM, and
// /ca-new.crt, the one of the authority that comes next, while it waits (root-certificates.ts). Open
// to everybody and over plain HTTP, too: a device gets it before it trusts HTTPS, and before there is an account. The type alone
// says what it is, without a name for a download: with that, iPhones offer it as a profile.
import type { X509Certificate } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { empty } from '../lib/answers.ts';
import { NEXT_CA_FILE } from './ca-file.ts';
import type { HostState } from './host-state.ts';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function registerCaFiles(app: Hono, host: HostState): void {
    const der = (c: Context, ca: X509Certificate | null): Response =>
        (ca === null ? empty(c, 404, NO_STORE) : c.body(Uint8Array.from(ca.raw), 200, { 'Content-Type': 'application/x-x509-ca-cert', ...NO_STORE }));
    app.get('/ca.crt', (c) => der(c, host.ca?.() ?? null));
    app.get(`/${NEXT_CA_FILE}`, (c) => der(c, host.nextCa?.() ?? null));
    app.get('/ca.pem', (c) => {
        const ca = host.ca?.() ?? null;
        return ca === null ? empty(c, 404, NO_STORE) : c.body(ca.toString(), 200, { 'Content-Type': 'application/x-pem-file', ...NO_STORE });
    });
}
