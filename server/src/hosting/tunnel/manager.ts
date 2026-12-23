// The tunnel of the server (#65 step 12, PR 12f; TunnelService.cs before): an address on the internet that leads to this
// server, through Cloudflare, localtunnel or Serveo. There is one at a time. A start does nothing while another one is under
// way or runs, and nothing at all while the switch "Tunnels" (Settings > General) is off. A stop ends whatever the start is
// doing, and what comes of it afterwards counts for nothing, also when another start has begun.
import { errorText } from '../../log.ts';
import { toLowerNet, isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { names } from '../../lib/outbound/names.ts';
import { TUNNELS_KEY } from '../../lib/reload.ts';
import { switchOn } from '../../lib/settings.ts';
import type { AppInfo } from '../../lib/app-info.ts';
import type { HostState, TunnelControl, TunnelStart, TunnelState } from '../host-state.ts';
import { tunnelSettings, type TunnelSettings } from '../settings.ts';
import { startCloudflared } from './cloudflared.ts';
import { english, errorFor, TunnelError } from './errors.ts';
import { serveoKeys } from './keys.ts';
import { startLocaltunnel } from './localtunnel.ts';
import { startServeo } from './serveo.ts';
import { SERVICES, TIMES, type Attempt, type Started, type TunnelParts } from './start.ts';

/** How long a stop waits until the program is gone and the files of the start are removed; it was killed before. */
const GONE_MS = 2_000;

export interface TunnelHost extends HostState {
    readonly tunnels: TunnelControl;
    /** Starts the tunnel that is to start with the server (tunnel.autostart); once the server is ready. */
    begin(): void;
}

export type TunnelHostOptions = Pick<TunnelParts, 'dataDir' | 'env' | 'log' | 'outbound'> & Partial<Pick<TunnelParts, 'names' | 'times' | 'services'>> & {
    readonly app: AppInfo;
    /** null: no database, so no tunnel */
    readonly db: DbAccess | null;
};

function begins(what: TunnelStart, attempt: Attempt): Promise<Started> {
    switch (what.kind) {
        case 'quick': return startCloudflared(null, null, attempt);
        case 'named': return startCloudflared(what.token, what.url, attempt);
        case 'localtunnel': return startLocaltunnel(toLowerNet(trimNet(what.subdomain)), attempt);
        case 'serveo': return startServeo(toLowerNet(trimNet(what.subdomain)), attempt);
    }
}

/** The start the settings ask for; null: none, or what it needs is missing. */
function wanted({ autostart, token, url, localtunnelSubdomain, serveoSubdomain }: TunnelSettings): TunnelStart | null {
    const given = (text: string | null): text is string => text !== null && !isBlank(text);
    switch (autostart) {
        case 'quick': return { kind: 'quick' };
        case 'named': return given(token) ? { kind: 'named', token, url } : null;
        case 'localtunnel': return given(localtunnelSubdomain) ? { kind: 'localtunnel', subdomain: localtunnelSubdomain } : null;
        case 'serveo': return given(serveoSubdomain) ? { kind: 'serveo', subdomain: serveoSubdomain } : null;
        case null: return null;
    }
}

export function openTunnels({ app, db, log, ...rest }: TunnelHostOptions): TunnelHost {
    let state: TunnelState = 'Stopped';
    let url: string | null = null;
    let failure: unknown = null;
    // The start that counts; a stop takes it away
    let run: AbortController | null = null;
    let launched: Promise<void> | null = null;
    let stopped = false;

    const allowed = (): boolean => db !== null && db.read((d) => switchOn(d, TUNNELS_KEY));

    function fail(own: AbortController, kind: string, error: unknown): void {
        state = 'Error';
        url = null;
        failure = error;
        log('error', 'the tunnel does not run', { event: 'tunnel-failed', kind, error: errorFor(error, english) });
        own.abort();
    }

    async function launch(what: TunnelStart, own: AbortController, access: DbAccess): Promise<void> {
        const { signal } = own;
        try {
            const started = await begins(what, {
                names, times: TIMES, services: SERVICES, ...rest, db: access, log, port: app.httpPort, signal,
                downloading: (on) => { if (!signal.aborted) state = on ? 'Downloading' : 'Starting'; },
            });
            if (signal.aborted) return;
            ({ url } = started);
            state = 'Running';
            log('info', 'the tunnel runs', { event: 'tunnel-started', kind: what.kind, url });
            await started.ended;
            if (started.ended !== null && !signal.aborted) fail(own, what.kind, new TunnelError((t) => t('The tunnel has ended by itself.')));
        } catch (error) {
            if (!signal.aborted) fail(own, what.kind, error);
        }
    }

    const tunnels: TunnelControl = {
        status: (t) => ({ state, url, error: failure === null ? null : errorFor(failure, t) }),
        start(what) {
            if (state !== 'Stopped' && state !== 'Error') return;
            if (db === null || !allowed()) return;
            run = new AbortController();
            state = 'Starting';
            url = failure = null;
            launched = launch(what, run, db);
        },
        publicKey: (() => {
            const keys = db === null ? null : serveoKeys(db, rest.env, log);
            return (renew: boolean) => keys?.publicKey(renew) ?? Promise.reject(new Error('there is no database'));
        })(),
    };
    return {
        app, tunnels,
        tunnel: () => tunnels.status(english),
        async stopTunnel() {
            if (state !== 'Stopped') log('info', 'the tunnel is stopped', { event: 'tunnel-stopped' });
            stopped = true;
            run?.abort();
            run = null;
            state = 'Stopped';
            url = failure = null;
            const late = AbortSignal.timeout(GONE_MS);
            await Promise.race([launched, new Promise((resolve) => late.addEventListener('abort', resolve, { once: true }))]);
        },
        begin() {
            // The server may be stopped before it was ready
            if (stopped) return;
            try {
                const what = db?.read((d) => wanted(tunnelSettings(d))) ?? null;
                if (what !== null) tunnels.start(what);
            } catch (error) {
                log('error', 'the tunnel could not be started with the server', { event: 'tunnel-failed', error: errorText(error) });
            }
        },
    };
}
