// The module-off part of the contract: each module is switched off, the cases tagged with it (`module` in
// cases/*.mjs) and the pages listed for it in modules.json are sent again, and the module is switched back on. The
// answers are in expected/modules-off-<module>.json, keyed "<area>/<case>|identity|lang|off:<module>".
//
// The switch is the AppSettings row module.<key>.enabled. The app reads it from the database on every request (no
// cache: SettingsService and AppSettingRepository go to the database each time), so the harness writes the row
// directly through node:sqlite while the server runs: "false" turns any module off, whatever its default. Afterwards
// the row gets back the value it had, or is removed if there was none, so that CHECK_WRITES=1 finds the table as the
// seed left it. The Settings page's ToggleModule would write a new UpdatedAt (and for a module that is off by default
// it stores no value at all instead of "false"), which the write check would count as a change.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expand } from './cases.mjs';
import { SEED_TIME } from './fixtures.mjs';

// The modules of the app (ModuleRegistry.cs), in the order of modules.json, which is the run order.
export const MODULES = ['sds', 'cost', 'forecast', 'webhooks', 'api', 'kits', 'jobs', 'numbers', 'maintenance', 'ai',
    'email', 'lookup'];

// readModules(): the records of modules.json, one per module, see README.md.
export const readModules = () => JSON.parse(readFileSync(new URL('../modules.json', import.meta.url), 'utf8'));

export const offArea = module => `modules-off-${module}`;

// offPlan(areas): one entry per module of modules.json, { module, area, runs }, each run { key, c, identity, lang }:
// first the cases tagged with the module, then the pages listed for it ("<area>/<case>"), each as every identity and
// language it names, in area and case order.
export function offPlan(areas, modules = readModules()) {
    const byRef = new Map(areas.flatMap(({ area, cases }) => cases.map(c => [`${area}/${c.name}`, c])));
    return modules.map(({ module, pages }) => {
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
}

const open = dataDir => new DatabaseSync(join(dataDir, 'inventory-dev.db'), { timeout: 5000 });

// switchOff(dataDir, module): sets module.<module>.enabled to "false" and returns a function that puts the row back as
// it was.
export function switchOff(dataDir, module) {
    if (!MODULES.includes(module)) throw new Error(`unknown module ${module}`);
    const key = `module.${module}.enabled`;
    const db = open(dataDir);
    let before;
    try {
        before = db.prepare('SELECT Value FROM AppSettings WHERE Key = ?').get(key);
        if (before) db.prepare('UPDATE AppSettings SET Value = ? WHERE Key = ?').run('false', key);
        else db.prepare('INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)').run(key, 'false', SEED_TIME);
    } finally {
        db.close();
    }
    return function restore() {
        const db = open(dataDir);
        try {
            if (before) db.prepare('UPDATE AppSettings SET Value = ? WHERE Key = ?').run(before.Value, key);
            else db.prepare('DELETE FROM AppSettings WHERE Key = ?').run(key);
        } finally {
            db.close();
        }
    };
}
