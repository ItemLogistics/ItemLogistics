// docs/database.md says what the code does (#50): its commands are taken, its addresses and settings are read, its files, versions and
// messages are those of the code, and its links lead somewhere. With a PostgreSQL (tests/postgres/run.sh) its SQL makes a database the app can
// work with, the data moves there, and the steps after a restore leave the audit history whole.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { HEAD_NOTE } from '../src/db/audit-head-file.ts';
import { copyFolder, COPY, DATABASE, PASSWORD, placeText, readPlace, type PostgresPlace } from '../src/db/place.ts';
import { PLACE_NOTE } from '../src/db/place-note.ts';
import { unfit } from '../src/db/postgres/migrate.ts';
import { dropOpen, EXPANDED_TO, MAIL_PLANNED_TO, MAIL_SUMMARY_DAY, SOFTWARE_DAY, SOFTWARE_TOLD } from '../src/db/notify-data.ts';
import { KNOWN_SECRET_KEY } from '../src/db/signin-data.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { AWAY } from '../src/lib/db-access.ts';
import { addressIn } from '../src/update/database.ts';
import { MAIN } from './db-helpers.ts';
import { inDatabase, onPostgres, placeOf, psql } from './postgres-helpers.ts';
import { dataFolder, noteOf, onFile } from './postgres-move-cases.ts';
import { REPOSITORY, repositoryTexts } from './texts-helpers.ts';

const read = (name: string): string => readFileSync(join(REPOSITORY, name), 'utf8');
const GUIDE = read('docs/database.md');
const DOCS = ['README.md', 'server/README.md', ...readdirSync(join(REPOSITORY, 'docs')).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];
const PAGES = ['en', 'de'].map((lang) => `server/src/modules/guide/text/${lang}/server.ts`);

interface Said { readonly code: number; readonly out: string; readonly err: string }
/** A command as itemlogistics-server starts it, with an environment of its own. */
const started = (args: readonly string[], env: Record<string, string>): Promise<Said> => new Promise((done) => {
    execFile(process.execPath, [MAIN, ...args], { env: { PATH: process.env['PATH'] ?? '', ...env } }, (error, out, err) => done({ code: error === null ? 0 : Number(error.code), out, err }));
});

/** The commands of itemlogistics-server in a text, each once, with a path for what is in < >. */
const commandsIn = (text: string): string[] => [...new Set([...text.matchAll(/sudo itemlogistics-server ([a-z][^`'\n(){}&]*?)(?=[`'\n(){}&]|$)/gm)]
    .map(([, line]) => line!.trim().replace(/<file>/, '/none/inventory.db').replace(/<time>/, '20260101T000000000Z').replace(/<name>/, 'v0002_x')))];

test('every command of the documents and of the guide in the app is one of the program', async () => {
    const wrapper = /^ {2}(migrate(?: \| \w+)+)\)/m.exec(read('linux/system/itemlogistics-server'))![1]!.split(' | ');
    const found = [...DOCS, ...PAGES].flatMap((name) => commandsIn(read(name)).map((line) => ({ name, line })));
    for (const line of ['database check', 'audit check', 'notify status', 'database move --from /var/lib/itemlogistics/inventory.db', 'database use --db /var/lib/itemlogistics/inventory.db',
        'database put-back --from /var/lib/itemlogistics/backups/20260101T000000000Z-migrate-to-v0002_x.db']) assert.ok(found.some((f) => f.name === 'docs/database.md' && f.line === line), line);
    for (const page of PAGES) assert.equal(commandsIn(read(page)).length, 4, page);
    // Nothing is there, so each is refused in a line of the log; one that is not known ends with 2 and the usage on stderr
    const env = { [DATABASE]: 'postgres:///none?host=/nowhere&user=nobody', ITEMLOGISTICS_DATA: '/none' };
    const lines = [...new Set(found.map(({ line }) => line))].filter((line) => line !== 'database put-back');
    assert.deepEqual(lines.filter((line) => !wrapper.includes(line.split(' ')[0]!)), []);
    const ends = await Promise.all(lines.map(async (line) => ({ line, ...await started(line.replace('/var/lib/itemlogistics', '/none').split(' '), env) })));
    // The CI runs the tests as root: a command that is known then says that it must not be
    const refused = (err: string): boolean => err === '' || process.getuid!() === 0 && err.includes(', never as root');
    assert.deepEqual(ends.filter(({ code, err }) => code !== 1 && (code !== 2 || !refused(err))).map(({ line, code, err }) => `${line}: ${code} ${err}`), []);
    for (const wrong of ['database move --db /none/x.db', 'database put-back', 'audit --entry 5', 'notify stop']) assert.equal((await started(wrong.split(' '), env)).code, 2, wrong);
});

test('the addresses, the settings and database.env are read as the document says', () => {
    const at = (address: string): PostgresPlace => readPlace({ [DATABASE]: address }, '') as PostgresPlace;
    const socket = at('postgres:///itemlogistics?host=/run/postgresql'), remote = at('postgres://itemlogistics@db.example:5432/itemlogistics');
    const addresses = new Set([...PAGES, 'docs/database.md'].flatMap((name) => [...read(name).matchAll(/postgres:\/\/[^\s"`]*[^\s"`.]/g)].map(([address]) => address)));
    assert.deepEqual([...addresses].map((address) => placeText(at(address))).sort(), [placeText(socket), 'PostgreSQL itemlogistics on /run/postgresql:5433', placeText(remote)].sort());
    assert.deepEqual([socket.tls, remote.tls, at('postgres:///itemlogistics?host=/run/postgresql&port=5433&user=stock').user], ['off', 'verify', 'stock']);
    for (const tls of ['verify', 'require', 'off'] as const) {
        assert.ok(GUIDE.includes(`| \`?tls=${tls}\` |`));
        assert.equal(at(`postgres://a@b.example/c?tls=${tls}`).tls, tls);
    }
    // The file as the commands and the example make it, for systemd and for the updater
    for (const name of [...PAGES, 'docs/database.md']) assert.equal(addressIn(/echo "(.*)" > \/etc\/itemlogistics\/database\.env/.exec(read(name))![1]!), 'postgres:///itemlogistics?host=/run/postgresql');
    const file = /```ini\n(ITEMLOGISTICS_DATABASE=[^`]*)```/.exec(GUIDE)![1]!;
    assert.equal(addressIn(file), 'postgres://itemlogistics@db.example:5432/itemlogistics');
    assert.match(file, new RegExp(`^${PASSWORD}=<password>$`, 'm'));
    // The example of a password with signs: in quotes systemd takes a \ before each of the four for the sign itself, and the updater reads the line
    const [, given, line, quoted] = /for `([^`]+)` the line is\n`((?:\w+)="([^`]+)")`/.exec(GUIDE)!;
    assert.deepEqual([line!.split('=')[0], quoted!.replace(/\\([\\"$`])/g, '$1')], [PASSWORD, given]);
    assert.equal(addressIn(`${line}\n${DATABASE}=postgres://a@b/c`), 'postgres://a@b/c');
    const settings = [...GUIDE.matchAll(/^\| `(ITEMLOGISTICS_\w+)` \|/gm)].map(([, name]) => name);
    assert.deepEqual(settings, [DATABASE, PASSWORD, COPY]);
    assert.equal(copyFolder({ [COPY]: 'off', ITEMLOGISTICS_DATA: '/data' }), null);
    for (const unit of ['linux/system/itemlogistics.service', 'linux/system/itemlogistics-server']) assert.match(read(unit), /EnvironmentFile=-\/etc\/itemlogistics\/database\.env/);
});

test('its files, versions, limits and messages are those of the code', () => {
    for (const name of [PLACE_NOTE, HEAD_NOTE]) {
        assert.ok(GUIDE.includes(`| \`${name}\` |`) && GUIDE.includes(`/var/lib/itemlogistics/${name}`), name);
        assert.ok(read('docs/operation.md').includes(`| \`${name}\` |`), name);
    }
    const facts = { shown: '', encoding: 'UTF8', schema: 'public', user: 'a', maySchema: true, mayTable: true };
    assert.match(GUIDE, /tried with PostgreSQL 15 to 18\. An older version is refused\./);
    assert.deepEqual([unfit({ ...facts, version: 150_000 }), unfit({ ...facts, version: 140_099 }) === null], [null, false]);
    assert.match(read('server/src/db/postgres/copy.ts'), /needRoom\(dataDir, 2 \* bytesOf\(.*\) \+ 16 \* MB,[^]*newBackup\(dataDir, head, new Date\(\), 3,/);
    assert.match(read('server/src/front/migrate.ts'), /timeoutMs = 10 \* 60_000/);
    assert.match(read('server/src/front/stop.ts'), /RESULTS_MS = 2_000/);
    assert.match(read('server/src/front/waiting.ts'), /lockMs: 60_000/);
    // While the start waits only the plain port is open, so no text may promise a page to somebody who uses HTTPS
    assert.match(read('server/src/front/waiting.ts'), /\}, \{ httpPort: port \}, log\);/);
    assert.match(GUIDE, /Meanwhile every page at `http:\/\/<server>:5050`[^]*?\*\*With HTTPS set up in the app\*\* the browser finds no server/);
    for (const page of PAGES) assert.match(read(page), /<li>[^\n]*<code>http:\/\/&lt;[Ss]erver&gt;:5050<\/code>[^\n]*HTTPS[^\n]*(?:no server until then|so lange keinen Server)/, page);
    // The script of the daily backup: a failed run leaves the older ones, and all names of a backup are those it gives
    const script = /```sh\n(#!\/bin\/sh\n[^`]*)```/.exec(GUIDE)![1]!.split('\n');
    assert.deepEqual([script[1], script.findIndex((line) => line.includes('pg_dump')) < script.findIndex((line) => line.startsWith('mv '))], ['set -e', true]);
    assert.match(GUIDE, /< \/var\/backups\/itemlogistics\/itemlogistics-<date>\.dump'/);
    // What the pages say, in the lines of the document
    const said = GUIDE.replace(/\s+/g, ' '), t = repositoryTexts().translator('en');
    for (const text of [AWAY, 'The connection to the database broke while saving.', t('PostgreSQL: {0} on {1}.', 'itemlogistics', '/run/postgresql:5432')]) assert.ok(said.includes(text), text);
    const code = ['db/postgres/errors.ts', 'db/postgres/migrate.ts', 'db/postgres/move.ts', 'db/postgres/put-back.ts', 'db/postgres/odd-values.ts', 'db/place-note.ts', 'front/waiting.ts', 'postgres/worker.ts']
        .map((name) => read(`server/src/${name}`)).join('\n').replaceAll('${PASSWORD}', PASSWORD);
    const messages = [...GUIDE.split('\n## Messages\n')[1]!.matchAll(/^\| `([^`]+)` \|/gm)].map(([, message]) => message!);
    assert.ok(messages.length >= 18);
    const installer = read('linux/system/install-database.sh');
    assert.deepEqual(messages.filter((message) => !code.includes(message) && !installer.includes(message)), []);
    for (const event of ['moved', 'converted', 'left-out', 'database-ready']) assert.ok(GUIDE.includes(`"event":"${event}"`) && code.includes(`'${event}'`), event);
});

test('every link of the documents to a file or a heading leads there', () => {
    const anchors = (text: string): Set<string> => new Set([...text.replace(/^```[^]*?^```/gm, '').matchAll(/^#{1,6} (.+)$/gm)]
        .map(([, heading]) => heading!.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').replaceAll(' ', '-')));
    const wrong = DOCS.flatMap((name) => [...read(name).matchAll(/\]\(([^)\s]+)\)/g)].map(([, to]) => to!).filter((to) => !/^[a-z]+:/.test(to)).filter((to) => {
        const [path = '', anchor] = to.split('#'), file = path === '' ? name : join(dirname(name), path);
        return !existsSync(join(REPOSITORY, file)) || (anchor !== undefined && !anchors(read(file)).has(anchor));
    }).map((to) => `${name}: ${to}`));
    assert.deepEqual(wrong, []);
    for (const name of ['README.md', 'server/README.md', 'docs/install.md', 'docs/operation.md', 'docs/updating.md']) assert.match(read(name), /\]\((?:\.\.\/)?(?:docs\/)?database\.md[#)]/, `${name} links to it`);
});

test('its SQL makes the account and the database, the data moves there, and what follows a restore keeps the history whole', onPostgres, async (t) => {
    const name = `t_guide_${randomBytes(6).toString('hex')}`, mine = (sql: string): string => sql.replace(/\bitemlogistics\b/g, name).replace(/\bitemlogistics_old\b/g, `${name}_old`);
    t.after(() => {
        for (const sql of [`DROP DATABASE IF EXISTS ${name}`, `DROP DATABASE IF EXISTS ${name}_old`, `DROP ROLE IF EXISTS ${name}`]) psql(inDatabase('postgres'), '', ['-c', sql]);
    });
    const lines = /```sql\n([^`]*)```/.exec(GUIDE)![1]!.trim().split('\n');
    assert.equal(lines.length, 2);
    for (const line of lines) psql(inDatabase('postgres'), mine(line));
    const { host } = placeOf(process.env['TEST_POSTGRES']!), { data, file } = dataFolder(t);
    // What a backup brings back beside sign-ins and messages: the summary and the software messages that were sent, and the key of the known browsers
    const kept = [MAIL_SUMMARY_DAY, SOFTWARE_DAY, KNOWN_SECRET_KEY], keptSql = `SELECT count(*) FROM "NodeState" WHERE "Key" IN ('${kept.join("', '")}')`;
    onFile(file, (db) => {
        for (const key of kept) db.prepare("INSERT OR REPLACE INTO NodeState (Key, Value) VALUES (?, 'x')").run(key);
        // A message in each state a backup can have it in, one that is not handed out yet, and what was told by them
        db.exec('DELETE FROM NotificationDeliveries; DELETE FROM Notifications');
        for (const [id, state] of ['sent', 'pending', 'sending', 'failed', null].entries()) {
            db.prepare("INSERT INTO Notifications (Id, Kind, Name, Payload, CreatedAt) VALUES (?, 'mail', 'software', '{}', 1)").run(id + 1);
            if (state !== null) db.prepare(`INSERT INTO NotificationDeliveries (NotificationId, Key, Channel, Target, Body, State, Attempts, NextAt, NotAfter, CreatedAt, DoneAt, LastResult)
                VALUES (?, ?, 'mail', 'a@example.test', ?, ?, 1, 0, 0, 0, ?, ?)`).run(id + 1, `k${id}`, state === 'sent' || state === 'failed' ? null : '{}', state, state === 'sent' || state === 'failed' ? 5 : null, state === 'failed' ? '550' : null);
        }
        for (const [key, value] of [[EXPANDED_TO, '4'], [MAIL_PLANNED_TO, '3'], [SOFTWARE_TOLD, '{"1 end":{"value":"2027-01-15 soon","in":[2]}}']]) db.prepare('INSERT OR REPLACE INTO NodeState (Key, Value) VALUES (?, ?)').run(key!, value!);
    });
    noteOf(file);
    const env = { [DATABASE]: `postgres:///${name}?host=${host}&user=${name}`, ITEMLOGISTICS_DATA: data }, last = ({ out }: Said): Record<string, unknown> => JSON.parse(out.trim().split('\n').at(-1)!) as Record<string, unknown>;

    const empty = await started(['database', 'check'], env);
    assert.deepEqual([empty.code, last(empty)['event'], last(empty)['tables']], [0, 'database-ready', 'none yet'], empty.out + empty.err);
    const moved = await started(['database', 'move', '--from', file], env);
    assert.deepEqual([moved.code, last(moved)['event']], [0, 'moved'], moved.out + moved.err);
    const full = await started(['database', 'check'], env);
    assert.deepEqual([full.code, last(full)['tables']], [0, 'those of the app']);

    // The statements of the steps after pg_restore, and the others with -c, as they stand there
    const statements = [...new Set([...GUIDE.matchAll(/-c (?:'([A-Z]+ [^'\\]+)'|"([A-Z]+ [^"\\]+)")/g)].map(([, one, two]) => one ?? two!))];
    const after = statements.filter((sql) => /^(?:DELETE|UPDATE)/.test(sql)), databases = statements.filter((sql) => !after.includes(sql));
    assert.deepEqual([after.length, psql(inDatabase(name), keptSql).trim(), databases.map((sql) => sql.split(' ').slice(0, 2).join(' '))], [4, '3', ['ALTER DATABASE', 'CREATE DATABASE', 'DROP DATABASE']]);
    psql(inDatabase(name), '', after.flatMap((sql) => ['-c', sql]));
    assert.equal(psql(inDatabase(name), 'SELECT count(*) FROM "Sessions"').trim(), '0');
    // The messages are then as a restore with SQLite leaves them: nothing open, nothing left to hand out, and what was sent and told is still known
    const queue = `SELECT (SELECT string_agg(concat_ws(' ', "NotificationId", "State", coalesce("LastResult", '-'), coalesce("Body", '-'), "DoneAt" IS NOT NULL), ', ' ORDER BY "Id") FROM "NotificationDeliveries")
        || ' | ' || (SELECT string_agg("Key" || ' ' || "Value", ', ' ORDER BY "Key") FROM "NodeState" WHERE "Key" IN ('${EXPANDED_TO}', '${MAIL_PLANNED_TO}', '${SOFTWARE_TOLD}', '${kept.join("', '")}'))`;
    const byHand = psql(inDatabase(name), queue).trim();
    const same = join(dataFolder(t).data, 'restored.db');
    copyFileSync(file, same);
    onFile(same, (db) => {
        dropOpen(asSqlite(db), 'restore');
        const rows = db.prepare(`SELECT NotificationId || ' ' || State || ' ' || coalesce(LastResult, '-') || ' ' || coalesce(Body, '-') || ' ' || CASE WHEN DoneAt IS NULL THEN 'f' ELSE 't' END AS row FROM NotificationDeliveries ORDER BY Id`).all();
        const state = db.prepare(`SELECT Key || ' ' || Value AS row FROM NodeState WHERE Key IN (?, ?, ?, ?, ?) ORDER BY Key`).all(EXPANDED_TO, MAIL_PLANNED_TO, SOFTWARE_TOLD, MAIL_SUMMARY_DAY, SOFTWARE_DAY);
        assert.equal(byHand, [rows, state].map((list) => list.map((r) => r['row']).join(', ')).join(' | '));
    });
    assert.equal(psql(inDatabase(name), keptSql).trim(), '0');
    const history = await started(['audit', 'check'], env), result = JSON.parse(history.out) as { fault: unknown; note: { found: boolean } };
    assert.deepEqual([history.code, result.fault, result.note.found], [0, null, true], history.err);
    // The way back to the file: used again as it stands there, with every sign-in ended and nothing left to send
    const back = commandsIn(GUIDE.split('\n## Back to SQLite\n')[1]!.split('\n## ')[0]!).map((line) => line.replace('/var/lib/itemlogistics/inventory.db', file));
    assert.deepEqual(back.map((line) => line.split(' --')[0]), ['database use', 'migrate']);
    for (const line of back) { const { code, out, err } = await started(line.split(' '), env); assert.equal(code, 0, `${line}: ${out}${err}`); }
    onFile(file, (db) => {
        const left = `SELECT (SELECT count(*) FROM Sessions WHERE EndedAt IS NULL) + (SELECT count(*) FROM NotificationDeliveries WHERE State IN ('pending', 'sending'))
            + (SELECT count(*) FROM NodeState WHERE Key IN ('${kept.join("', '")}')) AS n`;
        assert.equal(db.prepare(left).get()!['n'], 0);
    });
    for (const sql of databases) psql(inDatabase('postgres'), '', ['-c', mine(sql)]);
    assert.equal(last(await started(['database', 'check'], env))['tables'], 'none yet', 'a new one has taken its place');
});
