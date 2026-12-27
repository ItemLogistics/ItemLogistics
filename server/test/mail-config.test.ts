// The mail settings (#12, modules/email/mail-config.ts): what the card reads, the checks of a form, and which rows a save writes
// and deletes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withImmediate } from '../src/db/db.ts';
import { mailCard, saveMail, type MailForm } from '../src/modules/email/mail-config.ts';
import { mailReady } from '../src/notify/adapters/mail/index.ts';
import { mailSettings } from '../src/notify/settings.ts';
import { openDb } from './any-db.ts';
import { notifyDb, NOW, rows, setting } from './notify-helpers.ts';

const FORM: MailForm = { host: 'mail.example.test', port: 587, security: 'starttls', user: 'store', password: ' pa55 ', fromAddress: 'store@example.test', fromName: 'Lager' };

function setUp(t: { after(fn: () => void): void }) {
    const file = notifyDb(t);
    const db = openDb(file);
    t.after(() => db.close());
    return {
        file, db,
        save: (more: Partial<MailForm> = {}): string | null => withImmediate(db, () => saveMail(db, { ...FORM, ...more }, (key) => key, NOW)),
        stored: () => Object.fromEntries(rows(file, "SELECT Key, Value FROM AppSettings WHERE substr(Key, 1, 13) = 'module.email.'").map((r) => [String(r['Key']).slice(13), r['Value']])),
    };
}

test('the card before anything is stored, and after a save: never the password', (t) => {
    const { db, save, stored } = setUp(t);
    assert.deepEqual(mailCard(db), { smtp: { host: '', port: 587, security: 'starttls', user: '', passwordSet: false }, fromAddress: '', fromName: '' });
    assert.equal(mailReady(mailSettings(db)), false);
    assert.equal(save({ host: ' mail.example.test ', user: ' store ', fromAddress: ' store@example.test ' }), null);
    assert.deepEqual(stored(), { smtpHost: 'mail.example.test', smtpPort: '587', smtpSecurity: 'starttls', smtpUser: 'store', smtpPassword: ' pa55 ',
        fromAddress: 'store@example.test', fromName: 'Lager' }, 'trimmed, but not the password');
    assert.deepEqual(mailCard(db), { smtp: { host: 'mail.example.test', port: 587, security: 'starttls', user: 'store', passwordSet: true },
        fromAddress: 'store@example.test', fromName: 'Lager' });
    assert.equal(mailReady(mailSettings(db)), true);
});

test('the usual setups: 587 with STARTTLS, 465 with TLS, both with a login, and a relay with neither; a blank name', (t) => {
    const { db, save, stored } = setUp(t);
    for (const more of [{}, { port: 465, security: 'tls' }, { port: 25, security: 'none', user: '', password: '' }, { host: '192.168.1.5' }, { host: 'fd00::25' }, { host: 'mailhost' }]) {
        assert.equal(save(more), null, JSON.stringify(more));
        assert.equal(mailReady(mailSettings(db)), true, JSON.stringify(more));
    }
    assert.equal(save({ fromName: ' ' }), null);
    assert.equal('fromName' in stored(), false);
});

test('an empty password keeps the stored one, but not for another server; without a user name both rows go', (t) => {
    const { save, stored } = setUp(t);
    assert.equal(save({ password: '' }), 'Enter the password.');
    assert.deepEqual(stored(), {}, 'nothing written');
    assert.equal(save(), null);
    assert.equal(save({ password: '', host: 'MAIL.example.test', port: 465, security: 'tls', user: 'other' }), null);
    assert.deepEqual([stored()['smtpPassword'], stored()['smtpUser'], stored()['smtpPort']], [' pa55 ', 'other', '465']);
    const before = stored();
    assert.equal(save({ password: '', host: 'evil.example.test' }), 'The server name has changed. Enter the password again.');
    assert.deepEqual(stored(), before);
    assert.equal(save({ password: 'new', host: 'other.example.test' }), null);
    assert.equal(stored()['smtpPassword'], 'new');
    // a relay: the login is deleted, so going back asks for it again
    assert.equal(save({ user: '', password: 'typed', security: 'none' }), null);
    assert.deepEqual(['smtpUser' in stored(), 'smtpPassword' in stored()], [false, false]);
    assert.equal(save({ password: '', host: 'other.example.test' }), 'Enter the password.');
});

test('what is refused, and nothing is written', (t) => {
    const { save, stored } = setUp(t);
    const HOST = 'Enter a server name without a port, for example mail.example.com.';
    const PORT = 'Enter a port between 1 and 65535.';
    const INVALID = 'The request is not valid.';
    const ADDRESS = 'Enter a valid email address.';
    const cases: [Partial<MailForm>, string][] = [
        ...['', ' ', '...', 'smtp://mail.example.test', 'mail.example.test:587', 'mail example', 'user@mail', 'mail/x', 'mäil.test', '[::1]', 'a'.repeat(254)].map((host): [Partial<MailForm>, string] => [{ host }, HOST]),
        ...[0, -1, 65_536].map((port): [Partial<MailForm>, string] => [{ port }, PORT]),
        [{ security: 'none' }, 'A user name needs an encrypted connection. Choose STARTTLS or TLS.'],
        [{ security: 'ssl' }, INVALID], [{ security: '' }, INVALID],
        [{ host: 'mail\u0000.test' }, INVALID], [{ user: 'a\r\nb' }, INVALID], [{ password: 'a\nb' }, INVALID], [{ fromName: 'x\r\nBcc: y@z.test' }, INVALID], [{ fromAddress: 'a@b\u2028.test' }, INVALID],
        [{ user: 'u'.repeat(321) }, INVALID], [{ password: 'p'.repeat(1_025) }, INVALID],
        ...['', 'store', '@', 'a@', '@b.test', ' @b.test', 'a@b@c.test', 'a@b.test,c@d.test', 'Store <a@b.test>', 'a b@c.test'].map((fromAddress): [Partial<MailForm>, string] => [{ fromAddress }, ADDRESS]),
    ];
    for (const [more, error] of cases) assert.equal(save(more), error, JSON.stringify(more).slice(0, 80));
    assert.deepEqual(stored(), {});
});

test('the limits: the longest value of each field is saved, one more is refused', (t) => {
    const { save, stored } = setUp(t);
    const address = (length: number): string => '@b.test'.padStart(length, 'a');
    const HOST = 'Enter a server name without a port, for example mail.example.com.', PORT = 'Enter a port between 1 and 65535.', INVALID = 'The request is not valid.', ADDRESS = 'Enter a valid email address.';
    const cases: [field: keyof MailForm, row: string, longest: string | number, more: string | number, error: string][] = [
        ['host', 'smtpHost', 'h'.repeat(253), 'h'.repeat(254), HOST], ['port', 'smtpPort', 1, 0, PORT], ['port', 'smtpPort', 65_535, 65_536, PORT],
        ['user', 'smtpUser', 'u'.repeat(320), 'u'.repeat(321), INVALID], ['password', 'smtpPassword', 'p'.repeat(1_024), 'p'.repeat(1_025), INVALID],
        ['fromAddress', 'fromAddress', address(320), address(321), ADDRESS], ['fromName', 'fromName', 'n'.repeat(1_024), 'n'.repeat(1_025), INVALID],
    ];
    for (const [field, row, longest, more, error] of cases) {
        assert.equal(save({ [field]: longest }), null, `${field} ${String(longest).length}`);
        assert.equal(stored()[row], String(longest), field);
        assert.equal(save({ [field]: more }), error, `${field} ${String(more).length}`);
        assert.equal(stored()[row], String(longest), field);
    }
    // Too long for a server name or an address: the sentence about it, but above 1,024 characters it is no request of the card
    assert.deepEqual([save({ host: 'h'.repeat(1_024) }), save({ host: 'h'.repeat(1_025) })], [HOST, INVALID]);
    assert.deepEqual([save({ fromAddress: address(1_024) }), save({ fromAddress: address(1_025) })], [ADDRESS, INVALID]);
});

test('a stored port that is no number, or a security nobody knows, is not ready and shows the usual one', (t) => {
    const { file, db, save } = setUp(t);
    save();
    setting(file, 'module.email.smtpPort', '587x');
    assert.deepEqual([mailReady(mailSettings(db)), mailCard(db).smtp.port], [false, 587]);
});
