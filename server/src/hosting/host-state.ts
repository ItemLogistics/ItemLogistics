import type { AppInfo } from '../lib/app-info.ts';

export type TunnelState = 'Stopped' | 'Downloading' | 'Starting' | 'Running' | 'Error';
export interface HostState {
    readonly app: AppInfo;
    tunnel(): { readonly state: TunnelState; readonly url: string | null; readonly error: string | null };
    stopTunnel(): Promise<void>;
}
