// The certificate warnings of docs/offline-updates.md, section 7.2: the CA under two years ("plan the CA change") and
// under 90 days, the server certificate under 30 days (the one the app serves, else the last issued), a failed
// renewal, and a server clock before the CA's start or behind the last time the tool ran (an air-gapped server without
// a time source can drift or be set back).
const DAY = 86_400_000;

export interface Validity {
    readonly notBefore: Date;
    readonly notAfter: Date;
}

export interface WarningInput {
    readonly now: Date;
    /** The CA that issues; null when there is none (an imported certificate only). */
    readonly ca: Validity | null;
    /** The served certificate, else the last issued one; null when there is neither. */
    readonly leaf: Validity | null;
    /** What leaf is, for the text: by default "the last issued server certificate". */
    readonly leafName?: string;
    /** What to do when leaf ends soon: by default "issue a new one". */
    readonly leafAction?: string;
    /** The last time init or issue ran. */
    readonly lastSeen: Date | null;
    /** The last renewal that failed. */
    readonly renewFailed?: { readonly at: string; readonly message: string } | null;
}

const date = (d: Date): string => d.toISOString().slice(0, 10);
const daysLeft = (now: Date, end: Date): number => Math.floor((end.getTime() - now.getTime()) / DAY);

/** What a warning is about, for the app, which has its own texts. Kept for good: the app may be of another age than the updater. */
export const WARNING_CODES = ['clock', 'ca-ended', 'ca-due', 'ca-soon', 'leaf-ended', 'leaf-soon', 'renew-failed'] as const;
export type CertCode = typeof WARNING_CODES[number];

export interface CertWarning {
    readonly code: CertCode;
    readonly text: string;
}

/** The warnings, one line and one code each; none when all is well. */
export function certWarnings({ now, ca, leaf, leafName, leafAction, lastSeen, renewFailed }: WarningInput): CertWarning[] {
    const out: CertWarning[] = [];
    const warn = (code: CertCode, text: string): unknown => out.push({ code, text });
    if (ca && now < ca.notBefore) {
        warn('clock', `the server clock (${now.toISOString()}) is before the CA's start (${ca.notBefore.toISOString()}): set the time `
            + '(a LAN time source for chrony), or clients will refuse the certificates');
    } else if (lastSeen && now.getTime() < lastSeen.getTime() - 3_600_000) {
        warn('clock', `the server clock (${now.toISOString()}) is behind the last time the certificate tool ran `
            + `(${lastSeen.toISOString()}): check the time`);
    }
    if (ca) {
        const caLeft = daysLeft(now, ca.notAfter);
        if (caLeft < 0) warn('ca-ended', `the CA ended on ${date(ca.notAfter)}: every certificate it issued is refused; a new CA is needed`);
        else if (caLeft < 90) warn('ca-due', `the CA ends on ${date(ca.notAfter)} (in ${caLeft} days): make the CA change now`);
        else if (caLeft < 730) warn('ca-soon', `the CA ends on ${date(ca.notAfter)} (in ${caLeft} days): plan the CA change`);
    }
    if (leaf) {
        const name = leafName ?? 'the last issued server certificate';
        const action = leafAction ?? 'issue a new one';
        const left = daysLeft(now, leaf.notAfter);
        if (left < 0) warn('leaf-ended', `${name} ended on ${date(leaf.notAfter)}: ${action}`);
        else if (left < 30) warn('leaf-soon', `${name} ends on ${date(leaf.notAfter)} (in ${left} days): ${action}`);
    }
    if (renewFailed) warn('renew-failed', `the renewal failed on ${renewFailed.at}: ${renewFailed.message}`);
    return out;
}
