// What the pages see of the hosting while the .NET app is in front (`serve`, #65 step 11): the start's own data comes from --app
// (lib/app-info.ts). The tunnel is .NET's: its state is not known here, the pages ask /api/tunnel/status for it, and it is
// stopped by a value in the header of the next answer (lib/reload.ts).
import type { AppInfo } from '../lib/app-info.ts';
import { askReload } from '../lib/reload.ts';
import type { HostState } from './host-state.ts';

export const hostUnderDotnet = (app: AppInfo): HostState => ({
    app,
    tunnel: () => ({ state: 'Stopped', url: null, error: null }),
    stopTunnel: () => {
        askReload('tunnels');
        return Promise.resolve();
    },
});
