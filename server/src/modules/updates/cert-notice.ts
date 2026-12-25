// What there is to say about the certificate the app serves before devices refuse it (#103): for the overview and the tab
// "Certificates". Only while the app itself serves HTTPS with a certificate from a file: behind a proxy it is the proxy's, and one
// from Let's Encrypt renews itself. The days of the certificate are counted here, from the one that is served, so also where no
// updater is; about the server's own authority root says what is wrong (hosting/root-certificates.ts), as a code. A sentence goes
// when its cause goes; nobody closes it.
import { fromLocalCa } from '../../hosting/ca-file.ts';
import type { HostState } from '../../hosting/host-state.ts';
import { shortDate } from '../../pages/dates.ts';
import type { PageTexts } from '../../pages/texts.ts';
import type { CertCode } from '../../update/cert-warnings.ts';

const DAY = 86_400_000;
/** From fewer days on the end of the certificate is said, as root does it (update/cert-warnings.ts) */
const SOON_DAYS = 30;

/** all: on the tab, also what has time for years. */
export function certificateWarnings(texts: PageTexts, host: HostState, now: number, all = false): string[] {
    const served = host.app.proxy.enabled || host.https?.mode !== 'manual' ? undefined : host.https.chain()[0];
    if (served === undefined) return [];
    const { t } = texts, day = (iso: string): string => shortDate(texts, iso.slice(0, 10));
    const root = host.certificates?.() ?? null;
    const codes: Set<CertCode> = new Set(root !== null && root.local && fromLocalCa(served) ? root.codes : []);
    for (const code of ['leaf-ended', 'leaf-soon'] as const) codes.delete(code);
    const days = Math.floor((served.validToDate.getTime() - now) / DAY);
    if (days < 0) codes.add('leaf-ended');
    else if (days < SOON_DAYS) codes.add('leaf-soon');
    const say = (code: CertCode): string | null => {
        switch (code) {
            case 'clock': return t('The clock of the server is wrong. Certificates may be refused.');
            case 'ca-ended': return t('The certificate authority has ended. A new one is needed.');
            case 'ca-soon': case 'ca-due':
                return (code === 'ca-soon' && !all) || root?.caEnd == null ? null : t('The certificate authority ends on {0}. Plan the change.', day(root.caEnd));
            case 'leaf-ended': return t("The app's certificate has ended. Devices show a warning.");
            case 'leaf-soon': return t("The app's certificate ends on {0}.", day(served.validToDate.toISOString()));
            case 'renew-failed': return t('The certificate could not be renewed.');
        }
    };
    return [...codes].map(say).filter((text) => text !== null);
}
