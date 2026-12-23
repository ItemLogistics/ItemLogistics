// The routes of the tunnels (#65 step 12, PR 12f), for admins; the front has checked the sign-in, the role and the token.
//   GET  /api/tunnel/status                   { state, url, error }, the error in the language of the visitor
//   POST /api/tunnel/start-quick              each start answers 200 at once and goes on; 403 while the switch "Tunnels" is off
//   POST /api/tunnel/start-named              { token, publicUrl? }
//   POST /api/tunnel/start-localtunnel        { subdomain }
//   POST /api/tunnel/start-serveo             { subdomain }
//   POST /api/tunnel/generate-serveo-key      { publicKey }: the one there is, or a new one
//   POST /api/tunnel/regenerate-serveo-key    { publicKey }: a new one
//   POST /api/tunnel/stop
import type { Context, Hono } from 'hono';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { bindBody, isJsonNull, type Fields } from '../../lib/json-body.ts';
import { switchOn } from '../../lib/settings.ts';
import { errorText } from '../../log.ts';
import type { Texts, Translate } from '../../modules/texts/catalog.ts';
import type { Log } from '../../signin/store.ts';
import { language, roles } from '../../visitor.ts';
import type { HostState, TunnelStart } from '../host-state.ts';
import { TUNNELS_KEY } from '../settings.ts';

const MAX_BODY = 64 * 1024;
const NAMED = { token: 'string', publicUrl: 'string?' } as const;
const SUBDOMAIN = { subdomain: 'string' } as const;

/** Without the tunnels of the host (tests, or a server that has none) every start is refused. */
export function registerTunnelRoutes(app: Hono, db: DbAccess | null, texts: Texts, host: HostState, log: Log): void {
    const { tunnels } = host;
    type Answer = (c: Context, t: Translate) => Response | Promise<Response>;
    const admin = (answer: Answer) => (c: Context) =>
        (roles(c) ?? []).includes('Admin') ? answer(c, texts.translator(language(c))) : empty(c, 403);
    /** A start: refused while tunnels are off, before the body is looked at. */
    const start = (path: string, read: (c: Context, t: Translate) => Promise<TunnelStart | Response>): void =>
        void app.post(path, admin(async (c, t) => {
            if (db === null) return empty(c, 503);
            const off = () => jsonError(c, 403, t('Tunnels are turned off.'));
            if (!db.read((d) => switchOn(d, TUNNELS_KEY))) return off();
            const what = await read(c, t);
            if (what instanceof Response) return what;
            if (tunnels === undefined) return off();
            tunnels.start(what);
            return empty(c, 200);
        }));
    /** The body with a text that is not blank under the name, or the refusal. */
    const body = async <F extends Fields>(c: Context, t: Translate, fields: F, name: keyof F & string, missing: string) => {
        if (await isJsonNull(c, MAX_BODY)) return jsonError(c, 400, missing);
        const bound = await bindBody(c, { fields, phase: 'handler', onError: 'json', maxBytes: MAX_BODY }, t, () => null);
        return !(bound instanceof Response) && isBlank((bound[name] as string | null) ?? '') ? jsonError(c, 400, missing) : bound;
    };
    const key = (renew: boolean) => admin(async (c, t) => {
        if (tunnels === undefined) return empty(c, 503);
        try {
            return ok(c, { publicKey: await tunnels.publicKey(renew) });
        } catch (error) {
            log('error', 'no SSH key for Serveo could be made', { event: 'tunnel-key', error: errorText(error) });
            return jsonError(c, 500, t('Generation failed. Check that OpenSSH Client is installed.'));
        }
    });

    app.get('/api/tunnel/status', admin((c, t) => {
        const { state, url, error } = tunnels?.status(t) ?? host.tunnel();
        return ok(c, { state, url, error });
    }));
    start('/api/tunnel/start-quick', async () => ({ kind: 'quick' }));
    start('/api/tunnel/start-named', async (c, t) => {
        const given = await body(c, t, NAMED, 'token', t('Token is required.'));
        return given instanceof Response ? given : { kind: 'named', token: given.token ?? '', url: given.publicUrl };
    });
    const named = (kind: 'localtunnel' | 'serveo') => async (c: Context, t: Translate): Promise<TunnelStart | Response> => {
        const given = await body(c, t, SUBDOMAIN, 'subdomain', t('Subdomain is required.'));
        return given instanceof Response ? given : { kind, subdomain: given.subdomain ?? '' };
    };
    start('/api/tunnel/start-localtunnel', named('localtunnel'));
    start('/api/tunnel/start-serveo', named('serveo'));
    app.post('/api/tunnel/generate-serveo-key', key(false));
    app.post('/api/tunnel/regenerate-serveo-key', key(true));
    app.post('/api/tunnel/stop', admin(async (c) => {
        await host.stopTunnel();
        return empty(c, 200);
    }));
}
