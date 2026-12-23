// Why a mail did not go out, as a sentence for an admin (#12): after a test mail with the mail server's own words (masked
// by the adapter, notify/adapters/mail/smtp.ts), and for a stored result, which is only the code. Host and port come from
// the settings; without them (a visitor who may not see the mail server) no sentence that needs them is made.
import type { Translate } from '../texts/catalog.ts';
import type { MailResult } from '../../notify/adapters/mail/index.ts';
import type { MailSettings } from '../../notify/settings.ts';

/** The sentence of a code that needs no words of the server, or null for the four that have them, and for one that names host or port without settings. */
function sentence(t: Translate, code: string, s: MailSettings | null): string | null {
    switch (code) {
        case 'timeout': return t('The mail server did not answer in time. Check port and encryption: TLS usually uses port 465, STARTTLS port 587.');
        case 'stalled': return t('The mail server did not finish taking the mail in time.');
        case 'closed': return t('The mail server closed the connection. Check port and encryption.');
    }
    if (s === null) return null;
    const host = s.smtp.host ?? '', port = String(s.smtp.port ?? '');
    switch (code) {
        case 'dns': return t('The server name {0} was not found.', host);
        case 'no-server': return t('No mail server can be reached at {0}, port {1}.', host, port);
        case 'no-starttls': return t('The mail server offers no STARTTLS on port {0}.', port);
        case 'not-tls': return t('The mail server does not use TLS from the start on port {0}. Try STARTTLS.', port);
        case 'cert-untrusted': return t('The certificate of {0} is from an authority this server does not trust. The user guide describes how to add your own authority.', host);
        case 'cert-name': return t('The certificate of the mail server is not valid for the name {0}.', host);
        case 'cert-date': return t('The certificate of {0} has expired or is not valid yet.', host);
        default: return null;
    }
}

/** The answer to a test mail that did not go out. */
export function testText(t: Translate, r: MailResult, s: MailSettings): string {
    if (r.reason === 'not-configured') return t('Email is not set up yet.');
    if (r.reason === 'refused') return t('Enter a valid email address.'); // a list or a line break: not sent
    const said = r.message ?? '';
    const code = r.code ?? 'error';
    const known = sentence(t, code, s);
    if (known !== null) return known;
    switch (code) {
        case 'auth': return t('The mail server refused the user name or password: {0}', said);
        case 'sender': return t('The mail server refused the sender address: {0}', said);
        case 'recipient': return t('The mail server refused the recipient: {0}', said);
        default: return t('The mail server refused the mail: {0}', said);
    }
}

/** What became of the last mail of the queue: its LastResult, or the reason its mail server is down or paused; s null: without host and port. */
export function statusText(t: Translate, result: string, s: MailSettings | null): string {
    const known = sentence(t, result, s);
    if (known !== null) return known;
    switch (result) {
        case 'auth': return t('The mail server refused the user name or password.');
        case 'sender': return t('The mail server refused the sender address.');
        case 'recipient': return t('The mail server refused the recipient.');
        case 'later': case 'auth-later': case 'rejected': case 'greeting': case 'error': return t('The mail server refused the mail.');
        default: return t('The last email could not be sent.');
    }
}
