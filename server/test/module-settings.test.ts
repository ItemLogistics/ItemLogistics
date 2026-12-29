// What every stored form of a module's setting means to the code that asks for it (#65 step 15b): no row, NULL, empty, the
// usual values, another case, white space, and values no form of the app writes. The answers were written down from the
// functions as they were before the settings moved into the manifests (modules/<key>/module.ts); module-manifest.test.ts has
// the same for read().
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Db } from '../src/db/db.ts';
import { serviceOn } from '../src/modules/lookup/switches.ts';
import { mailCard } from '../src/modules/email/mail-config.ts';
import { extraAddresses, mailEvents, mailLanguage, summaryMode, type MailEvent } from '../src/notify/mail-options.ts';
import { mailRoles } from '../src/notify/mail-people.ts';
import { mailSettings } from '../src/notify/settings.ts';
import { frameSettings } from '../src/pages/context.ts';
import { countRequest, countsKits } from '../src/modules/kits/kit-count.ts';
import { accessTo, type At } from './any-db.ts';
import { NOW, setting, sql } from './notify-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { addItem, answer, DAY, stepApp, stepDb } from './step7-helpers.ts';

/** undefined: no row */
type Stored = string | null | undefined;
type Answers = readonly (readonly [stored: Stored, value: unknown])[];

/** Stores each form in turn and compares the answer. */
async function check(t: { after(fn: () => void): void }, key: string, ask: (db: Db, file: At) => unknown, answers: Answers, file = stepDb(t, 'kits')): Promise<void> {
    const access = accessTo(file);
    for (const [stored, value] of answers) {
        if (stored === undefined) sql(file, 'DELETE FROM AppSettings WHERE Key = ?', key); else setting(file, key, stored);
        assert.deepEqual(await access.read((db) => ask(db, file)), value, `${key}: ${JSON.stringify(stored)}`);
    }
}

const ON: Answers = [[undefined, true], [null, true], ['', true], ['true', true], ['false', false], ['False', true], ['FALSE', true], [' false', true], ['0', true]];
const OFF: Answers = [[undefined, false], [null, false], ['', false], ['true', true], ['false', false], ['True', false], ['TRUE', false], ['true ', false], ['1', false]];
/** A text that is kept as it is stored; none: what no row and NULL mean */
const asStored = (none: unknown, ...texts: string[]): Answers => [[undefined, none], [null, none], ...['', ' ', 'a', ...texts].map((text) => [text, text] as const)];

test('the currency: "$" without a value, else the text as it is, also an empty and a long one', async (t) => {
    await check(t, 'module.cost.currency', (_, file) => frameSettings(accessTo(file)).currency, asStored('$', '€', ' € ', '<b>"CHF"</b>', 'Swiss francs'));
    const file = stepDb(t, 'cost'), { call } = stepApp(file);
    for (const [stored, value] of asStored('$', '€', 'Swiss francs')) {
        if (stored === undefined) sql(file, "DELETE FROM AppSettings WHERE Key = 'module.cost.currency'"); else setting(file, 'module.cost.currency', stored);
        assert.equal((await (await call('/api/cost/valuation')).json() as { currency: string }).currency, value, JSON.stringify(stored));
    }
});

test('the days of the forecast: a whole number above 0, else 30, on the Settings page and in the forecast', async (t) => {
    const { file: page, ask } = settingsApp(t);
    const file = stepDb(t, 'forecast'), { call } = stepApp(file);
    const item = addItem(file, 'Paper', { quantity: 30 });
    sql(file, "INSERT INTO StockMovements (InventoryItemId, ChangeType, Quantity, Timestamp) VALUES (?, 'Consume', 1, ?)", item,
        new Date(NOW - DAY / 2).toISOString().replace('T', ' ').replace('Z', ''));
    for (const [stored, days] of [[undefined, 30], [null, 30], ['', 30], ['45', 45], ['1', 1], [' 7 ', 7], ['+7', 7], ['007', 7], ['0', 30], ['-3', 30], ['7.5', 30],
        ['seven', 30], ['1e3', 30], ['100000', 100_000], ['2147483647', 2_147_483_647], ['2147483648', 30]] as const) {
        for (const f of [page, file])
            if (stored === undefined) sql(f, "DELETE FROM AppSettings WHERE Key = 'module.forecast.windowdays'"); else setting(f, 'module.forecast.windowdays', stored);
        assert.match(await (await ask('?tab=modules&section=forecast')).text(), new RegExp(`name="windowDays" value="${days}"`), String(stored));
        const [, , body] = await answer(await call('/api/forecast'));
        assert.equal((JSON.parse(body) as { avgDailyUse: number }[])[0]!.avgDailyUse, 1 / days, String(stored));
    }
});

test('kits: counted only with "true"; the window gets the mode as it is stored, "used" without one', async (t) => {
    await check(t, 'module.kits.reconcile', countsKits, OFF);
    const file = stepDb(t, 'kits');
    setting(file, 'module.kits.reconcile', 'true');
    await check(t, 'module.kits.reconcile.mode', (db) => (countRequest(db, 1) as { mode: string }).mode, asStored('used', 'used', 'remain', 'Remain', 'other'), file);
    const { file: page, ask } = settingsApp(t);
    for (const [stored, mode] of [[undefined, 'used'], [null, 'used'], ['', 'used'], ['used', 'used'], ['remain', 'remain'], ['Remain', 'used'], [' remain', 'used'], ['other', 'used']] as const) {
        if (stored === undefined) sql(page, "DELETE FROM AppSettings WHERE Key = 'module.kits.reconcile.mode'"); else setting(page, 'module.kits.reconcile.mode', stored);
        const html = await (await ask('?tab=modules&section=kits')).text();
        assert.deepEqual([...html.matchAll(/id="kits-mode-([a-z]+)"[^>]*? checked/g)].map((m) => m[1]), [mode], JSON.stringify(stored));
    }
});

test('the lookup services: on unless "false"', async (t) => {
    for (const service of ['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'] as const) await check(t, `privacy.lookup.${service}`, (db) => serviceOn(db, service), ON);
});

test('the mail server: a missing value stays missing, and the card proposes the usual port and encryption', async (t) => {
    const texts = [['smtpHost', 'host', 'mail.example.com'], ['smtpUser', 'user', 'Store'], ['smtpPassword', 'password', ' pass word '], ['smtpSecurity', 'security', 'tls', 'TLS', 'other']] as const;
    for (const [key, field, ...more] of texts) await check(t, `module.email.${key}`, (db) => mailSettings(db).smtp[field], asStored(null, ...more, 'x'.repeat(1_100)));
    for (const field of ['fromAddress', 'fromName'] as const) await check(t, `module.email.${field}`, (db) => mailSettings(db)[field], asStored(null, 'Store@example.com', 'x'.repeat(1_100)));
    await check(t, 'module.email.smtpPort', (db) => [mailSettings(db).smtp.port, mailCard(db).smtp.port], [[undefined, [null, 587]], [null, [null, 587]], ['', [null, 587]],
        ['587', [587, 587]], ['025', [25, 25]], ['0', [0, 0]], ['99999', [99_999, 99_999]], ['100000', [null, 587]], [' 25', [null, 587]], ['+25', [null, 587]], ['-1', [null, 587]], ['587x', [null, 587]]]);
    await check(t, 'module.email.smtpSecurity', (db) => mailCard(db).smtp.security, asStored('starttls', 'tls', 'none', 'TLS'));
    await check(t, 'module.email.smtpHost', (db) => mailCard(db).smtp.host, asStored('', 'mail.example.com'));
    await check(t, 'module.email.smtpUser', (db) => mailCard(db).smtp.user, asStored('', 'Store'));
    await check(t, 'module.email.smtpPassword', (db) => mailCard(db).smtp.passwordSet, [[undefined, false], [null, false], ['', false], [' ', false], ['secret', true]]);
    for (const field of ['fromAddress', 'fromName'] as const) await check(t, `module.email.${field}`, (db) => mailCard(db)[field], asStored('', 'Store@example.com'));
});

test('the mail notifications: who, about what, the summary, the language', async (t) => {
    const on: Readonly<Record<Exclude<MailEvent, 'software'>, boolean>> = { checkout: false, checkin: false, lost: true, lowstock: true, login: false };
    for (const [event, byDefault] of Object.entries(on) as [MailEvent, boolean][]) await check(t, `email.notify.${event}`, (db) => mailEvents(db).has(event), byDefault ? ON : OFF);
    // Software and licences (#459) only while their module is on
    await check(t, 'email.notify.software', (db) => mailEvents(db).has('software'), ON, stepDb(t, 'software'));
    await check(t, 'email.notify.software', (db) => mailEvents(db).has('software'), [[undefined, false], ['true', false]]);
    await check(t, 'email.roles', mailRoles, [[undefined, []], [null, []], ['', []], ['Admin', [0]], ['Staff, Admin', [0, 3]], ['admin', []], ['Admin,Nobody', [0]], [' Manager ,', [1]]]);
    await check(t, 'email.recipients', extraAddresses, [[undefined, []], [null, []], ['', []], ['a@one.test', ['a@one.test']], [' A@one.test ,b@two.test,a@ONE.test', ['A@one.test', 'b@two.test']], ['nobody', []]]);
    await check(t, 'email.summary.mode', summaryMode, [[undefined, 'off'], [null, 'off'], ['', 'off'], ['off', 'off'], ['daily', 'daily'], ['weekly', 'weekly'], ['Daily', 'off'], ['monthly', 'off']]);
    await check(t, 'email.language', mailLanguage, [[undefined, 'en'], [null, 'en'], ['', 'en'], ['en', 'en'], ['de', 'de'], ['DE', 'en'], ['de-DE', 'en'], ['fr', 'en']]);
});
