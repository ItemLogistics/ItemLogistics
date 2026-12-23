// What the pages see of the hosting (#65 steps 11 and 12): the start's own data and the tunnel.
import type { AppInfo } from '../lib/app-info.ts';

export type TunnelState = 'Stopped' | 'Downloading' | 'Starting' | 'Running' | 'Error';
export interface HostState {
    readonly app: AppInfo;
    /** false: this server cannot order certificates (yet), so the network tab does not offer Let's Encrypt (#65 step 12). */
    readonly letsEncrypt?: boolean;
    tunnel(): { readonly state: TunnelState; readonly url: string | null; readonly error: string | null };
    stopTunnel(): Promise<void>;
}
