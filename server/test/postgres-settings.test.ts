// Settings > Database with PostgreSQL (#50): which database is in use, no download and no restore, and the handlers for both say who makes
// the backup, behind the same check of the role; and what the App Info says before an update. With SQLite: settings-database.test.ts and
// settings-update.test.ts. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DATABASE } from '../src/db/place.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { tempFolder } from './db-helpers.ts';
import { ourDatabase, onPostgres } from './postgres-helpers.ts';
import { settingsOn } from './settings-helpers.ts';

const NOT_HERE = 'The backup is made on the database server. It cannot be downloaded or restored here.';
const HIER = 'Die Sicherung erfolgt auf dem Datenbankserver. Hier lässt sie sich weder herunterladen noch einspielen.';

test('the tab names the database without its account, and has neither card nor script for a backup', onPostgres, async (t) => {
    const { place } = ourDatabase(t), { ask } = settingsOn(place, { dataDir: tempFolder(t) });
    for (const [lang, title, where, texts] of [
        ['en', 'Database in use', `PostgreSQL: ${place.database} on ${place.host}:${place.port}.`, `${NOT_HERE} Certificates and keys are in the data folder of this server and need a backup of their own.`],
        ['de', 'Verwendete Datenbank', `PostgreSQL: ${place.database} auf ${place.host}:${place.port}.`, `${HIER} Zertifikate und Schlüssel liegen im Datenordner dieses Servers und brauchen eine eigene Sicherung.`],
    ] as const) {
        const page = (await (await ask('?tab=database', { lang })).text()).replaceAll('&#xE4;', 'ä').replaceAll('&#xFC;', 'ü');
        for (const text of [title, where, texts]) assert.ok(page.includes(text), `${lang}: ${text}`);
        for (const none of ['RestoreBackup', 'DownloadBackup', 'settings-database.js', 'user=', `${place.user}@`]) assert.ok(!page.includes(none), none);
    }
    for (const lang of ['en', 'de'] as const) {
        const info = await (await ask('?tab=info', { lang })).text();
        assert.ok(info.includes(`<dd>PostgreSQL: ${place.database} (${place.host}:${place.port})</dd>`), `${lang}: App Info`);
    }
    const viewer = await (await ask('?tab=database', { roles: 'Viewer' })).text();
    assert.ok(!viewer.includes('Database in use'), 'only for admins');
});

test('the download and the restore are refused with the reason, and for others than admins as always', onPostgres, async (t) => {
    const { place } = ourDatabase(t), { app, request, lines } = settingsOn(place, { dataDir: tempFolder(t) });
    const said = `/Settings?tab=database&error=${encodeURIComponent(NOT_HERE)}`;
    const ask = (query: string, options: Parameters<typeof request>[1] = {}): Promise<Response> => Promise.resolve(app.request(request(query, options)));
    assert.equal((await ask('?handler=DownloadBackup')).headers.get('Location'), said);
    const body = 'SQLite format 3\0', headers = { 'Content-Type': 'application/octet-stream' };
    assert.equal((await ask('?handler=RestoreBackup', { method: 'POST', body, headers })).headers.get('Location'), said);
    const script = await ask('?handler=RestoreBackup&sending=abc', { method: 'POST', body, headers: { ...headers, Accept: 'application/json' }, lang: 'de' });
    assert.ok((await script.text()).includes(encodeURIComponent(HIER)));
    assert.ok(!((await ask('?handler=DownloadBackup', { roles: 'Manager' })).headers.get('Location') ?? '').includes('error='), 'the role first');
    assert.deepEqual(lines, []);
});

test('before an update the page says that the data is not in the backup and does not go back, though the server has taken the address out of its environment', onPostgres, async (t) => {
    assert.equal(process.env[DATABASE], undefined);
    const { place } = ourDatabase(t), { ask } = settingsOn(place, { dataDir: tempFolder(t), host: { ...NO_HOST, updates: () => 'ready' } });
    for (const [lang, said] of [['en', /A backup is taken first, but the data in the PostgreSQL database is not in it\..* but the data does not go back: .*under backups\./],
        ['de', /aber ohne die Daten der PostgreSQL-Datenbank\..*die Daten aber nicht: .*unter backups\./]] as const) {
        const page = await (await ask('?tab=info', { lang, shell: { https: true } })).text();
        assert.match(page.slice(page.indexOf('id="update-about"'), page.indexOf('id="update-sending"')), said);
    }
});
