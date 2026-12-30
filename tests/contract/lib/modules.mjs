// The module-off part of the contract: each module is switched off, the cases tagged with it (`module` in
// cases/*.mjs) and the pages listed for it in modules.json are sent again, and the module is switched back on. The
// answers are in expected/modules-off-<module>.json, keyed "<area>/<case>|identity|lang|off:<module>". Last, every module is
// off at once: the same cases, one record file per case file (expected/modules-off-all-<area>.json, "...|off:all").
//
// The switch is the AppSettings row module.<key>.enabled. The app reads it from the database on every request (no
// cache: SettingsService and AppSettingRepository go to the database each time), so the harness writes the row
// directly (lib/app-db.mjs) while the server runs: "false" turns any module off, whatever its default. Afterwards
// the row gets back the value it had, or is removed if there was none, so that CHECK_WRITES=1 finds the table as the
// seed left it. The Settings page's ToggleModule would write a new UpdatedAt (and for a module that is off by default
// it stores no value at all instead of "false"), which the write check would count as a change.
import { readFileSync } from 'node:fs';
import { counterOf, dbFile, inWrite, setCounter } from './app-db.mjs';
import { expand } from './cases.mjs';
import { FIXTURES, SEED_TIME } from './fixtures.mjs';

// The modules of the app (server/src/modules/registry.ts), in the order of modules.json, which is the run order.
export const MODULES = ['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'jobs', 'orders', 'services', 'software', 'numbers', 'asset-number',
    'maintenance', 'machines', 'seals', 'scan-views', 'email', 'lookup', 'reports', 'labels', 'search', 'audit'];

// readModules(): the records of modules.json, one per module, see modules.md.
export const readModules = () => JSON.parse(readFileSync(new URL('../modules.json', import.meta.url), 'utf8'));

export const offArea = module => `modules-off-${module}`;

// In the place of a module: every module of MODULES.
export const ALL = 'all';

// offPlan(areas): one entry per module of modules.json, { module, area, runs }, each run { key, c, identity, lang }:
// first the cases tagged with the module, then the pages listed for it ("<area>/<case>"), each as every identity and
// language it names, in area and case order.
//
// Then one entry per case file with every module off: { module: 'all', area: 'modules-off-all-<area>', runs }, each case
// sent above once, whatever modules it was sent for. Without the requests that lack the token or carry a wrong one: they
// are refused before any module is asked for, which the runs above show for each route.
export function offPlan(areas, modules = readModules()) {
    const byRef = new Map(areas.flatMap(({ area, cases }) => cases.map(c => [`${area}/${c.name}`, c])));
    const single = modules.map(({ module, pages }) => {
        const runs = [];
        const add = (ref, c) => {
            for (const { identity, lang } of expand(c, true))
                runs.push({ key: `${ref}|${identity}|${lang}|off:${module}`, c, identity, lang });
        };
        for (const { area, cases } of areas)
            for (const c of cases.filter(c => c.module === module)) add(`${area}/${c.name}`, c);
        for (const ref of pages) {
            if (!byRef.has(ref)) throw new Error(`modules.json: ${module} lists the page ${ref}, which is no case`);
            add(ref, byRef.get(ref));
        }
        return { module, area: offArea(module), runs };
    });
    const sent = new Set(single.flatMap(({ runs }) => runs.map(r => r.c)));
    const all = areas.map(({ area, cases }) => ({
        module: ALL, area: offArea(`${ALL}-${area}`),
        runs: cases.filter(c => sent.has(c) && c.csrf !== false && !c.tokenOf).flatMap(c => expand(c, true)
            .map(({ identity, lang }) => ({ key: `${area}/${c.name}|${identity}|${lang}|off:${ALL}`, c, identity, lang }))),
    }));
    return [...single, ...all.filter(({ runs }) => runs.length > 0)];
}

// inTransaction(dataDir, work): runs work(db) in one write transaction, so that it writes all or nothing.
const inTransaction = (dataDir, work) => inWrite(dbFile(dataDir), work);

// putSettings(dataDir, values): writes each { key: value } into AppSettings (an existing row gets the value, a missing
// one is added with the seed's time) and returns a function that puts the rows back as they were: the old value, or no
// row, and the id counter of the table as before, so that no gap in the ids is left. Both write all keys or none. Also
// the `setting` of a write case (lib/writes.mjs).
export function putSettings(dataDir, values) {
    const before = new Map();
    const sequence = inTransaction(dataDir, db => {
        const seq = counterOf(db, 'AppSettings');
        for (const [key, value] of Object.entries(values)) {
            const row = db.prepare('SELECT Value FROM AppSettings WHERE Key = ?').get(key);
            before.set(key, row);
            if (row) db.prepare('UPDATE AppSettings SET Value = ? WHERE Key = ?').run(value, key);
            else db.prepare('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run(key, value, SEED_TIME);
        }
        return seq;
    });
    return function restore() {
        inTransaction(dataDir, db => {
            for (const [key, row] of before) {
                if (row) db.prepare('UPDATE AppSettings SET Value = ? WHERE Key = ?').run(row.Value, key);
                else db.prepare('DELETE FROM AppSettings WHERE Key = ?').run(key);
            }
            if (sequence !== undefined && [...before.values()].some(row => !row))
                setCounter(db, 'AppSettings', Math.max(sequence, db.prepare('SELECT coalesce(max(Id), 0) AS id FROM AppSettings').get().id));
        });
    };
}

// switchOff(dataDir, module): sets module.<module>.enabled to "false", with ALL that of every module, and returns a
// function that puts the rows back as they were.
export function switchOff(dataDir, module) {
    if (module !== ALL && !MODULES.includes(module)) throw new Error(`unknown module ${module}`);
    return putSettings(dataDir, Object.fromEntries((module === ALL ? MODULES : [module]).map(m => [`module.${m}.enabled`, 'false'])));
}

// The pages that link scripts only while their module is on, which is off in the seed; phase A meets their versions with switchedOnPages.
// entry: links them only when anything is agreed with a client too (#461).
const SWITCHED_ON = [{ module: 'orders', path: '/Orders' }, { module: 'services', path: '/Services' }, { module: 'services', path: '/Clients', entry: true },
    { module: 'software', path: '/Software' }, { module: 'seals', path: '/Terminal' }, { module: 'scan-views', path: '/Terminal' }];

// putEntry(dataDir): something agreed with the client of the seed, and a function that takes it away again, id counter included.
function putEntry(dataDir) {
    const sequence = inTransaction(dataDir, db => {
        const seq = counterOf(db, 'ClientServices');
        db.prepare("INSERT INTO ClientServices (ClientId, Name, CreatedAt, UpdatedAt) VALUES (?, 'Maintenance', ?, ?)").run(FIXTURES.client, SEED_TIME, SEED_TIME);
        return seq;
    });
    return () => inTransaction(dataDir, db => {
        db.prepare('DELETE FROM ClientServices').run();
        setCounter(db, 'ClientServices', sequence);
    });
}

// switchedOnPages(who, dataDir): those pages as an admin with their module on, for their asset versions (expected/assets.json); they are no records of their own.
export async function switchedOnPages(who, dataDir) {
    const texts = [];
    for (const { module, path, entry = false } of SWITCHED_ON) {
        const back = [putSettings(dataDir, { [`module.${module}.enabled`]: 'true' })];
        try {
            if (entry) back.push(putEntry(dataDir));
            const { status, text } = await who.request('admin', { path, lang: 'en' });
            if (status !== 200) throw new Error(`${path} with its module on: ${status}`);
            texts.push(text);
        } finally {
            for (const restore of back) restore();
        }
    }
    return texts;
}

// The ntfy settings of the Settings page (read by Node, server/src/notify/settings.ts): the server, topic and token,
// and a switch per kind of push.
export const NTFY_KINDS = ['checkout', 'checkin', 'lost', 'lowstock', 'login'];

// ntfyOn(dataDir, { server, topic, token }): sets up ntfy push notifications with every kind switched on, the same way
// as switchOff (the server reads the settings from the database for every push), and returns a function that puts the
// rows back. The seed sets none, so ntfy is off in every other case.
export function ntfyOn(dataDir, { server, topic, token }) {
    return putSettings(dataDir, {
        'ntfy.server': server, 'ntfy.topic': topic, 'ntfy.token': token,
        ...Object.fromEntries(NTFY_KINDS.map(kind => [`ntfy.notify.${kind}`, 'true'])),
    });
}

// noMail(dataDir): takes the mail server's settings (module.email.*) and those of the mails about events (email.*, #13)
// away again, as the seed has none and the cards can only replace them.
// After the write areas that set one up (their setUp).
export const noMail = dataDir => inTransaction(dataDir, db =>
    db.prepare("DELETE FROM AppSettings WHERE substr(Key, 1, 6) = 'email.' OR (substr(Key, 1, 13) = 'module.email.' AND Key <> 'module.email.enabled')").run());

// pointHook(dataDir, id, url): points the webhook endpoint id at url and returns a function that puts its address back.
// For a seeded endpoint that is off: a delivery to it would reach the receiver and show.
export function pointHook(dataDir, id, url) {
    const before = inTransaction(dataDir, db => {
        const row = db.prepare('SELECT Url FROM WebhookEndpoints WHERE Id = ?').get(id);
        if (!row) throw new Error(`no webhook endpoint ${id}`);
        db.prepare('UPDATE WebhookEndpoints SET Url = ? WHERE Id = ?').run(url, id);
        return row;
    });
    return function restore() {
        inTransaction(dataDir, db => db.prepare('UPDATE WebhookEndpoints SET Url = ? WHERE Id = ?').run(before.Url, id));
    };
}
