// What the three ways to start a tunnel have in common (#65 step 12, PR 12f): cloudflared.ts, localtunnel.ts, serveo.ts.
import type { DbAccess } from '../../lib/db-access.ts';
import type { Outbound } from '../../lib/outbound/http.ts';
import type { Names } from '../../lib/outbound/names.ts';
import type { Log } from '../../signin/store.ts';

/** Limits and pauses, in milliseconds where nothing else is said; the tests make them short. */
export interface TunnelTimes {
    /** How long a tunnel of Cloudflare may take to name its address */
    readonly address: number;
    /** A tunnel with a token whose program still runs after this counts as running */
    readonly named: number;
    /** How long ssh may take to say that the tunnel is there, or why not */
    readonly ssh: number;
    /** The longest silence during the download of cloudflared */
    readonly silence: number;
    /** The most bytes cloudflared may have: about five times what it has today */
    readonly size: number;
    /** One question to localtunnel.me, and the pauses before the next tries when it cannot be reached */
    readonly ask: number;
    readonly retries: readonly number[];
    /** The pause before a connection of localtunnel is opened again: the first one, and what it grows to while connecting fails */
    readonly pause: number;
    readonly longestPause: number;
    /** Connecting to localtunnel's server */
    readonly connect: number;
}

export const TIMES: TunnelTimes = {
    address: 30_000, named: 3_000, ssh: 45_000, silence: 30_000, size: 200 * 1024 * 1024, ask: 20_000, retries: [2_000, 4_000, 8_000, 15_000],
    pause: 250, longestPause: 30_000, connect: 15_000,
};

/** Where the tunnels are asked for; the tests name others. */
export interface Services {
    readonly cloudflared: string;
    /** The address of a localtunnel is asked for here, and its connections go to the same host. */
    readonly localtunnel: string;
}

export const SERVICES: Services = {
    cloudflared: 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
    localtunnel: 'https://localtunnel.me/',
};

export interface TunnelParts {
    readonly db: DbAccess;
    readonly dataDir: string;
    /** The port of this server the tunnel leads to */
    readonly port: number;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly log: Log;
    readonly outbound: Outbound;
    readonly names: Names;
    readonly times: TunnelTimes;
    readonly services: Services;
}

/** One start: stop ends it, whatever it is doing. */
export interface Attempt extends TunnelParts {
    /** Comes when the tunnel is stopped or did not start: every program, connection and wait of the start ends */
    readonly signal: AbortSignal;
    /** Says that a program is being fetched first, and that this is over */
    downloading(on: boolean): void;
}

export interface Started {
    readonly url: string;
    /** Resolves when the tunnel's program has ended; null: it has none */
    readonly ended: Promise<unknown> | null;
}
