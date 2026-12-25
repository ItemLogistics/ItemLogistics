// What the pages see of the hosting (#65 steps 11 and 12).
import type { AppInfo } from '../lib/app-info.ts';
import type { UpdaterState } from './updater.ts';

export interface HostState {
    readonly app: AppInfo;
    /** The issuer whose certificate is missing in the served file (certificate.ts issuerNotice); null or left out: none */
    readonly missingIssuer?: string | null;
    /** Whether updates can be installed here (updater.ts), as it is at this moment; left out: 'dev' */
    readonly updates?: () => UpdaterState;
}
