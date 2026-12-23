// What the pages see of the hosting (#65 steps 11 and 12): the start's own data and the tunnel.
import type { AppInfo } from '../lib/app-info.ts';
import type { Translate } from '../modules/texts/catalog.ts';

export type TunnelState = 'Stopped' | 'Downloading' | 'Starting' | 'Running' | 'Error';
export interface TunnelStatus { readonly state: TunnelState; readonly url: string | null; readonly error: string | null }

/** What a start needs of each kind of tunnel; url: the public address of a named one, when it is known. */
export type TunnelStart = { readonly kind: 'quick' } | { readonly kind: 'named'; readonly token: string; readonly url: string | null }
    | { readonly kind: 'localtunnel' | 'serveo'; readonly subdomain: string };

/** What the routes of the tunnels need (hosting/tunnel/). */
export interface TunnelControl {
    /** How the tunnel stands, its error in the language of the reader */
    status(t: Translate): TunnelStatus;
    /** Begins and goes on by itself; does nothing while a tunnel starts or runs, or while tunnels are switched off. */
    start(what: TunnelStart): void;
    /** The public SSH key for Serveo, made when there is none yet, or anew */
    publicKey(renew: boolean): Promise<string>;
}

export interface HostState {
    readonly app: AppInfo;
    /** false: this server cannot order certificates (yet), so the network tab does not offer Let's Encrypt (#65 step 12). */
    readonly letsEncrypt?: boolean;
    /** The issuer whose certificate is missing in the served file (certificate.ts issuerNotice); null or left out: none */
    readonly missingIssuer?: string | null;
    /** How the tunnel stands, its error in English */
    tunnel(): TunnelStatus;
    stopTunnel(): Promise<void>;
    /** Missing under .NET, whose own the tunnels are, and as long as this server has none: every start is refused then */
    readonly tunnels?: TunnelControl;
}
