// A certificate with other names, asked for in the browser (#103, docs/https-local-ca.md, "Names from the browser"):
//   POST /api/certificates/names   {dns, ips}: 202 {id}; its state comes from GET /api/updates/status
// For whoever may install an update (gate.ts), and one at a time with updates and restores. Only names and addresses root has
// named for it (hosting/root-certificates.ts) are asked for; root checks them again, and what else a certificate needs is not here.
import type { Hono } from 'hono';
import { SERVER_REQUEST } from '../../audit/setting-values.ts';
import { whoOf } from '../../audit/who.ts';
import { take } from '../../hosting/busy.ts';
import { jsonError, ok } from '../../lib/answers.ts';
import { bookingTime } from '../../lib/guard.ts';
import { bodyUpTo } from '../../lib/json-body.ts';
import { setValue } from '../../lib/settings.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { MAX_ASKED, MAX_REQUEST, requestText, type Asked } from '../../update/web-files.ts';
import { user } from '../../visitor.ts';
import { requestGate, type GateOptions } from './gate.ts';

/** Two lists of text and nothing else, each entry once; null: something else. */
function askedIn(bytes: Uint8Array): Asked | null {
    let body: unknown;
    try {
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
        return null;
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 2) return null;
    const { dns, ips } = body as Record<string, unknown>;
    const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
    return isList(dns) && isList(ips) ? { dns: [...new Set(dns)], ips: [...new Set(ips)] } : null;
}

export function registerCertificateRoute(app: Hono, o: GateOptions & { readonly log: Log }): void {
    const { db, host, log, now } = o, { allowed, underWay, kept } = requestGate(o);

    app.post('/api/certificates/names', async (c) => {
        const go = await allowed(c, 'cert');
        if (go instanceof Response) return go;
        const { t, uploads } = go;
        if (host.app.proxy.enabled || host.https?.mode !== 'manual')
            return jsonError(c, 409, t('HTTPS is off, or it does not use this certificate. Check the tab "Network".'));
        const early = kept(c, go, await uploads.last(), true);
        if (early !== null) return early;
        const bytes = await bodyUpTo(c.req.raw, MAX_REQUEST);
        const asked = bytes === null ? null : askedIn(bytes);
        if (bytes !== null && asked === null) return jsonError(c, 400, t('The request is not valid.'));
        // What root takes has the same limit, and three fields more
        if (asked === null || asked.dns.length + asked.ips.length > MAX_ASKED || Buffer.byteLength(requestText('0'.repeat(32), asked)) > MAX_REQUEST)
            return jsonError(c, bytes === null ? 413 : 400, t('That is too much for one certificate. Choose at most {0} names and addresses.', MAX_ASKED));
        if (asked.dns.length + asked.ips.length === 0) return jsonError(c, 400, t('Choose at least one name or address.'));
        const names = host.certificates?.()?.names;
        if (!asked.dns.every((name) => names?.dns.includes(name))) return jsonError(c, 400, t('One of these names is not approved at the server.'));
        if (!asked.ips.every((ip) => names?.ips.includes(ip)))
            return jsonError(c, 400, t('The server no longer has one of these addresses. Load the page again and choose anew.'));
        // Once more, as the body may have taken its time; from here on nothing is awaited until the request is claimed
        const late = kept(c, go, await uploads.last(), true);
        if (late !== null) return late;
        const release = take('update');
        if (release === null) return underWay(c, t);
        const upload = uploads.claimCertificate(user(c)?.username ?? null, release);
        try {
            // First the entry of the audit history, as for an update
            await db!.write(whoOf(c), (d) => setValue(d, SERVER_REQUEST, JSON.stringify({ kind: 'cert', ...asked, at: new Date(now()).toISOString() }), new Date(now())), bookingTime(c));
            log('info', 'a certificate was asked for in the browser', { event: 'certificate-requested', names: [...asked.dns, ...asked.ips].join(', '), user: user(c)?.id ?? null });
            uploads.request(upload, asked);
        } catch (error) {
            uploads.unclaim();
            if (!isBusy(error)) throw error;
            log('warn', 'a certificate was not asked for in time', { event: 'certificate-not-requested', error: errorText(error) });
            return jsonError(c, 503, t('The data is in use right now. Try again.'));
        }
        return ok(c, { id: upload.id }, 202);
    });
}
