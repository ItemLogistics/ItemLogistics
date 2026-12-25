// What the pages see of the hosting (#65 steps 11 and 12).
import type { X509Certificate } from 'node:crypto';
import type { AppInfo } from '../lib/app-info.ts';
import type { Uploads } from '../modules/updates/state.ts';
import type { ServedHttps } from './ca-file.ts';
import type { UpdaterState } from './updater.ts';

export interface HostState {
    readonly app: AppInfo;
    /** The issuer whose certificate is missing in the served file (certificate.ts issuerNotice); null or left out: none */
    readonly missingIssuer?: string | null;
    /** What is served over HTTPS (ca-file.ts); null or left out: HTTPS is off here, or a proxy has it */
    readonly https?: ServedHttps | null;
    /** The certificate for the devices (ca-file.ts caForDevices): the files and the pages take it from here; null or left out: none */
    readonly ca?: () => X509Certificate | null;
    /** Whether updates can be installed here (updater.ts), as it is at this moment; left out: 'dev' */
    readonly updates?: () => UpdaterState;
    /** The update on its way in the browser (modules/updates/state.ts); left out: none can be sent */
    readonly uploads?: Uploads;
}
