// The key of a licence (#459): it is encrypted in SoftwareEntries, and it leaves the server by one route alone, POST /api/software/{id}/key, for Admin
// and Manager, which records who had it shown. Markers are saved, replaced, removed and shown, each once with a write that fails and once for real, and
// then looked for in every table, also their own, every file of the data folder, every answer, the history with its page and its file, and the log. So
// is the encrypted text, but for its own column, and what is in licence.key. What becomes of the keys without that file is in licence-key-lost.test.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { readKeyFile } from '../src/db/licence-key-file.ts';
import { MODULES } from '../src/modules/registry.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ROUTES } from '../src/routes/table.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { failing, folderOf, openDb, whole } from './any-db.ts';
import { licence, software, withSoftware } from './software-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { justSent, longer, NOW, rows, setting, sql } from './step7-helpers.ts';

const KEY = 'software-key-'.padEnd(43, 'k'), FAILED = 'the write failed', NOT_VALID = '{"error":"The request is not valid."}';
const KIM = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'] as const;

function fixture(t: TestContext) {
    const s = withSoftware(t), lines: string[] = [];
    for (const { key } of MODULES) setting(s.file, `module.${key}.enabled`, 'true');
    let now = NOW;
    const app = createApp(KEY, texts, (level, msg, fields = {}) => void lines.push(JSON.stringify([level, msg, fields])), { assets, db: longer(s.access), now: () => now });
    /** Every answer but those of the key route. */
    const answers: [string, string][] = [];
    const ask = async (method: string, path: string, { role = 'Admin', body, user = true }: { role?: string | null; body?: unknown; user?: boolean } = {}): Promise<{ status: number; text: string; res: Response }> => {
        now += 1_000;
        const res = await app.request(`http://node${path}`, {
            method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
            headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...justSent(), 'Content-Type': 'application/json', ...(role === null ? {} : { [ROLES_HEADER]: role }), ...(user ? { [USER_HEADER]: KIM } : {}),
                [SHELL_HEADER]: encodeShell(shell({ user: role === null ? null : {}, path: path.split('?')[0]!, returnUrl: '%2F' })) },
        });
        const text = await res.text(), head = JSON.stringify([...res.headers]);
        if (!/^\/api\/software\/\w+\/key$/.test(path)) answers.push([`${role} ${method} ${path}`, `${head} ${text}`]);
        return { status: res.status, text, res };
    };
    /** Once with a history that cannot be written, and once for real. */
    const twice = async (path: string, body: unknown): Promise<string> => {
        const mended = failing(s.file, 'AFTER INSERT', 'AuditEntries', FAILED), failed = await ask('POST', path, { body });
        mended();
        assert.deepEqual([failed.status, noted()], [500, 0], path);
        const { status, text } = await ask('POST', path, { body });
        assert.deepEqual([status, noted()], [200, 0], text);
        return text;
    };
    /** What PostgreSQL has noted of the changed rows and not taken away again; SQLite has no such table. */
    const noted = (): number => {
        const db = openDb(s.file, { readOnly: true });
        try { return Number(db.postgres?.own('SELECT count(*) AS n FROM "AuditNoted"').get()?.['n'] ?? 0); } finally { db.close(); }
    };
    const shown = (): unknown[] => rows(s.file, "SELECT EntityType, EntityId, UserId, Username FROM AuditEntries WHERE Action = 'LicenceKeyShown' ORDER BY Id").map((r) => Object.values(r).map((v) => (typeof v === 'bigint' ? Number(v) : v)));
    return { ...s, ask, twice, noted, shown, lines, answers };
}

test('saved, replaced, shown and removed, each also with a write that fails: a key is encrypted in its column and in the answer of its route, and nowhere else', async (t) => {
    const s = fixture(t), MARK = 'M4RK3R', NOTE = 'N0T3S', keys = ['one', 'two', 'three', 'four', 'five'].map((which) => `${MARK}-${which}\r\nline=2`), asked = { name: 'Adobe CC', seats: 5, endsOn: '2027-01-10', notes: `${NOTE}-1` };
    const [one, two, three, four, five] = keys as [string, string, string, string, string], secrets: string[] = [MARK, NOTE, ...keys.flatMap((key) => [...['hex', 'base64', 'base64url'].map((as) => createHash('sha256').update(key).digest(as as 'hex')), Buffer.from(key).toString('base64')])];
    let id = 0; // PostgreSQL does not use the number of a failed write again
    /** In no table as it is, and encrypted only in its own; nor is it in a file. */
    const kept = (key: string | null, where: string): void => {
        assert.equal(s.key(id), key, where);
        const now = s.sealed(id);
        if (now !== null && !secrets.includes(now)) secrets.push(now);
        const own = [NOTE, now];
        for (const [table, content] of JSON.parse(whole(s.file)) as [string, unknown][]) for (const secret of secrets)
            assert.ok(table === 'SoftwareEntries' && own.includes(secret) || !JSON.stringify(content).includes(secret), `${where}: ${table} holds ${secret}`);
        const folder = folderOf(s.file);
        for (const name of readdirSync(folder)) if (statSync(join(folder, name)).isFile()) assert.ok(!readFileSync(join(folder, name)).includes(MARK), `${where}: ${name}`);
    };
    assert.deepEqual(readdirSync(folderOf(s.file)).filter((name) => name.includes('licence')), [], 'without a licence key there is no file');
    const change = async (more: object): Promise<string> => s.twice('/api/software/change', { requestId: `change ${s.lines.length} ${s.answers.length}`, id, updatedAt: s.updatedAt(id), removeKey: false, ...asked, ...more });
    const added = JSON.parse(await s.twice('/api/software/add', { requestId: 'add', kind: 'licence', ...asked, endsOn: '2026-12-20', key: one })) as Record<string, unknown>;
    id = Number(added['id']);
    assert.deepEqual([added['hasKey'], added['notes']], [true, `${NOTE}-1`]);
    const fileKey = readKeyFile(folderOf(s.file))!.keys[0]!.bytes;
    secrets.push(...(['hex', 'base64', 'base64url'] as const).map((as) => fileKey.toString(as)));
    kept(one, 'saved');
    const renewed = JSON.parse(await s.twice('/api/software/renew', { requestId: 'renew', id, endsOnBefore: '2026-12-20', endsOn: '2027-01-10', key: five, seats: null })) as Record<string, unknown>;
    assert.deepEqual([renewed['hasKey'], renewed['endsOn'], 'key' in renewed], [true, '2027-01-10', false]);
    kept(five, 'renewed');
    await change({ key: two });
    kept(two, 'replaced');
    await change({ notes: `${NOTE}-2` });
    kept(two, 'left as it is');

    // Shown: not when that cannot be recorded
    const mended = failing(s.file, 'AFTER INSERT', 'AuditEntries', FAILED), failed = await s.ask('POST', `/api/software/${id}/key`);
    mended();
    assert.deepEqual([failed.status, failed.text, failed.res.headers.get('cache-control'), s.noted(), s.shown()], [503, '', 'no-cache, no-store', 0, []]);
    assert.ok(s.lines.some((line) => line.includes('a licence key was not shown') && line.includes(FAILED)));
    for (const role of ['Admin', 'Manager']) {
        const { status, text, res } = await s.ask('POST', `/api/software/${id}/key`, { role });
        assert.deepEqual([status, JSON.parse(text), res.headers.get('cache-control'), s.noted()], [200, { key: two }, 'no-cache, no-store', 0], role);
    }
    assert.deepEqual(s.shown(), [['Software', id, 1, 'alex'], ['Software', id, 1, 'alex']]);
    kept(two, 'shown');

    // Refused: the answer and the log say nothing of it
    const refused = async (more: object, body: string): Promise<void> => {
        for (const [path, rest] of [['/api/software/add', { kind: 'licence' }], ['/api/software/change', { id, updatedAt: s.updatedAt(id), removeKey: false }]] as const) {
            const { status, text } = await s.ask('POST', path, { body: { requestId: `no ${path}`, ...rest, ...asked, ...more } });
            assert.deepEqual([status, text], [400, body], path);
        }
        const renew = await s.ask('POST', '/api/software/renew', { body: { requestId: 'no renew', id, endsOnBefore: '2027-01-10', endsOn: '2027-01-01', seats: 5, ...more } });
        assert.deepEqual([renew.status, renew.text], [400, 'name' in more ? 'The new end must be after Jan 10, 2027.' : body]);
    };
    await refused({ key: three.padEnd(4_001, 'x') }, 'The licence key can have at most 4000 characters.');
    await refused({ key: `${three}\u0000` }, 'The licence key contains characters that cannot be printed.');
    await refused({ key: [three] }, NOT_VALID);
    await refused({ key: three, name: '' }, 'Name is required.');
    const system = await s.ask('POST', '/api/software/add', { body: { requestId: 'system', kind: 'software', name: 'Debian', key: three } });
    assert.deepEqual([system.status, system.text], [400, 'The request is not valid.']);
    await s.ask('POST', '/api/software/add', { body: `{"requestId":"x","kind":"licence","name":"x","seats":1,"key":"${three}` });
    kept(two, 'refused');

    // Every page, tab, file and answer there is, for everybody, also when somebody looks for the key
    await s.add('software', software({ notes: `${NOTE}-3` }));
    s.drill();
    const paths = [...ROUTES.filter((r) => r.method === 'GET' && !r.pattern.includes('{')).flatMap((r) => [r.pattern, ...(r.handlers ?? []).filter((h) => h !== 'DownloadBackup').map((h) => `${r.pattern}?handler=${h}`)]),
        `/Software?open=${id}`, '/Software?add=licence', '/Software?show=all', '/Software?show=due', '/?todo=software', '/Reports?tab=audit', '/Reports?tab=audit&print=true', '/Reports?tab=activity', '/api/inventory/item/1', '/api/inventory/item/1/audit', '/Settings?tab=modules', '/Settings?tab=categories',
        ...[id, id + 1, 99].map((one) => `/api/software/${one}`), ...['/api/inventory/search?q=', '/api/scan?code=', '/api/search/items?q='].map((at) => `${at}line%3D2`)];
    for (const role of [...ROLES, null]) for (const path of paths) await s.ask('GET', path, { role });
    assert.ok(s.answers.length > 200);
    for (const [at, text] of s.answers) {
        const isWriter = /^(?:Admin|Manager) /.test(at);
        for (const secret of secrets) if (secret !== NOTE || !isWriter) assert.ok(!text.includes(secret), `${at} holds ${secret}`);
        // Whether there is one is said to nobody else either
        if (!isWriter) assert.doesNotMatch(text, /hasKey|software-key/, at);
    }
    const [admin, staff] = ['Admin', 'Staff'].map((role) => s.answers.find(([at]) => at === `${role} GET /api/software/${id}`)![1]);
    assert.ok(admin!.includes('"hasKey":true') && admin!.includes(NOTE) && staff!.includes('"name":"Adobe CC"'));
    const csv = s.answers.find(([at]) => at === 'Admin GET /Reports?handler=ExportAuditCsv')![1], history = s.answers.find(([at]) => at === 'Admin GET /Reports?tab=audit')![1];
    for (const text of [csv, history]) for (const said of ['Licence key set (the value is not kept)', 'Licence key changed (the value is not kept)', 'Notes changed (the value is not kept)', 'LicenceKeyShown']) assert.ok(text.includes(said), said);

    await change({ removeKey: true });
    kept(null, 'removed');
    assert.deepEqual([(await s.ask('POST', `/api/software/${id}/key`)).status, s.shown().length], [404, 2]);
    await change({ key: four });
    await s.twice('/api/software/delete', { id });
    kept(null, 'deleted with its entry');
    const last = [(await s.ask('GET', '/Reports?tab=audit')).text, (await s.ask('GET', '/Reports?handler=ExportAuditCsv')).text, s.lines.join('\n')];
    for (const text of last) for (const secret of secrets) assert.ok(!text.includes(secret), secret);
    assert.ok(last[0]!.includes('Licence key removed (the value is not kept)'));
});

test('the route of the key: who gets it, by which method, what there is without one, and nothing is kept on the way', async (t) => {
    const s = fixture(t), id = await s.add('licence', licence({ key: 'AB-12' })), bare = await s.add('licence', licence()), system = await s.add('software', software());
    const status = async (path: string, options: Parameters<typeof s.ask>[2] = {}, method = 'POST'): Promise<[number, string]> => {
        const { status, text, res } = await s.ask(method, path, options);
        if (method === 'POST' && status !== 403) assert.match(res.headers.get('cache-control') ?? '', /no-store/, `${path} ${status}`);
        assert.ok(status === 200 || !text.includes('AB-12'), path);
        return [status, text];
    };
    const at = `/api/software/${id}/key`;
    assert.deepEqual(await status(at), [200, '{"key":"AB-12"}']);
    for (const role of ['Staff', 'Viewer', null]) assert.equal((await status(at, { role }))[0], 403, String(role));
    for (const method of ['GET', 'HEAD']) assert.ok([404, 405].includes((await status(at, {}, method))[0]), method);
    for (const path of [bare, system, 99, 'x', '1.0', '99999999999'].map((one) => `/api/software/${one}/key`)) assert.deepEqual(await status(path), [404, ''], path);
    assert.deepEqual(await status(at, { user: false }), [503, '']);
    assert.equal(s.shown().length, 1, 'only what was shown is recorded');
    setting(s.file, 'module.software.enabled', 'false');
    assert.deepEqual(await status(at), [404, '']);
    assert.equal(s.shown().length, 1);
    // Without the history there is nobody to tell it
    setting(s.file, 'module.software.enabled', 'true');
    setting(s.file, 'module.audit.enabled', 'false');
    assert.deepEqual(await status(at), [200, '{"key":"AB-12"}']);
    assert.equal(s.shown().length, 1);
    // One with what the form would refuse is given out as it is
    sql(s.file, 'UPDATE SoftwareEntries SET LicenceKey = ? WHERE Id = ?', s.keys.encrypt('</script>"\t\\ä'), id);
    assert.deepEqual(JSON.parse((await status(at))[1]), { key: '</script>"\t\\ä' });
});

test('in the source, the column is named by these files alone, and no statement takes every column of its table', () => {
    const root = fileURLToPath(new URL('../src/', import.meta.url));
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((name) => /\.(?:ts|json)$/.test(name)).sort(), text = (name: string): string => readFileSync(join(root, name), 'utf8');
    assert.deepEqual(files.filter((name) => text(name).includes('LicenceKey')), ['audit/tables.ts', 'db/postgres/client.ts', 'db/v0006-software.ts', 'modules/audit/describe.ts', 'modules/audit/kinds.ts',
        'modules/texts/stored.ts', 'stock/licence-key.ts', 'stock/software-read.ts', 'stock/software.ts']);
    // Read, it is only whether there is one
    assert.deepEqual([...text('stock/software-read.ts').matchAll(/"LicenceKey".{12}/g)].map(([found]) => found), ['"LicenceKey" IS NOT NULL']);
    // and in the settings which key of the file each names
    assert.deepEqual([...text('stock/licence-key.ts').matchAll(/.{7}"LicenceKey".{7}/g)].map(([found]) => found), ['substr("LicenceKey", 1, 12', ' WHERE "LicenceKey" IS NOT', 'substr("LicenceKey", 1, 12']);
    for (const name of files) assert.doesNotMatch(text(name), /\*\s+FROM "?(?:SoftwareEntries|DeviceSoftware)/, name);
});
