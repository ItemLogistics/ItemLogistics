// Where Node asks whether a module is on, found by reading server/src (no server, no build). Used by the gate in
// modules.test.mjs: a file that checks a module is listed under "node" in modules.json, and a route whose handler checks
// one is listed under "routes", which demands a case with the module off.
//
// A check is, with comments left out and the key in any quotes:
//   isOn(db, 'x'), moduleRefused(c, db, 'x')                        modules/registry.ts, lib/module-guard.ts
//   isOn(db)                                                        of stock/numbers.ts: the numbers module
//   modules.x, modules['x'], const { x } = ctx.modules              a value of the map of all modules, which is always
//   enabledMap(db).x, enabledMap(db)['x'], const { x } = enabledMap(db)      called `modules` when it has a name
//   managed('x', ...                                                a helper that takes the key first (HELPERS)
//   'module.x.enabled'                                              the setting itself
//   module: 'x' in the route table (lib/module-guard.ts checks it) and in the handlers of the Settings page (its index.ts does)
// What asks for a module without naming it, or gives one of these functions or the map another name, is `unread`: it must
// be one of the known places in HELPERS. The map gets another name in a pattern ({ modules: on }, also of a parameter), in
// a declaration, assignment or property (on = ctx.modules, { on: ctx.modules }), or as a parameter or variable of the type
// ModuleMap, Record<string, boolean> or PageContext['modules']. Behind any other type the scan does not see it.
// The scripts of the pages in the folders of the modules are left out: they decide nothing for the server.
// The migrations are left out: they write the settings of modules, also of removed ones, and answer nothing.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isBrowserScript } from '../../../server/src/pages/module-scripts.ts';
import { callsOf, closing, definitions, parts, reach, readCode, registrations } from './node-source.mjs';

const SRC = new URL('../../../server/src/', import.meta.url).pathname;

/**
 * The files that check a module by a key they are given: `takes` their own functions that take it as the first argument
 * (none: other files call them; `at` is its place where it is not the first), `unread` each such check as it is written.
 */
export const HELPERS = {
    // The module of the route that was asked for, from the route table
    'lib/module-guard.ts': { takes: [], unread: ['isOn(d, key)', 'moduleRefused(c, db, entry.module)'] },
    // The module whose page a thing of the audit history has, for the link to it
    'modules/audit/names.ts': { takes: [], unread: ['modules[needs]'] },
    // The names of the switches of all modules, for the lines of the history
    'modules/audit/setting-names.ts': { takes: [], unread: ['`module.${module.key}.enabled`'] },
    // The module a section or a part of the user guide needs, for the note above it
    'modules/guide/page.ts': { takes: [], unread: ['modules[key]'] },
    'modules/guide/parts.ts': { takes: [], unread: ['modules[key]'] },
    'modules/registry.ts': { takes: [], unread: ['`module.${key}.enabled`'] },
    'modules/reports/tabs.ts': { takes: ['withModule', 'managed'], unread: ['modules[key]', 'modules[key]'] },
    // The module of the handler that was asked for, from handlers.ts
    'modules/settings/index.ts': { takes: [], unread: ['moduleRefused(c, access, handler.module)'] },
    // The module of each connection, from its manifest
    'modules/settings/internet-list.ts': { takes: [], unread: ['modules[module.key]', 'modules[module.key]'] },
    // The module of the screen, one a link or a setting needs, and for SaveModule the one its form names
    'modules/settings/module-screen.ts': { takes: [], unread: ['enabledMap(db)', 'moduleRefused(c, deps.db, module.key)', 'modules[module.key]', 'modules[needs]', 'modules[needs]'] },
    'modules/settings/modules.ts': { takes: [], unread: ['`module.${module.key}.enabled`', 'modules[module.key]', 'modules[section]'] },
    'modules/settings/tabs.ts': { takes: ['writersWith'], unread: ['modules[module]'] },
    // The module of the page that was asked for, from the route table
    'pages/not-found.ts': { takes: [], unread: ['modules[m.key]'] },
};

/** The functions that are given the key, and which argument it is. */
const KEY_AT = { isOn: 1, moduleRefused: 2 };
/** The files with a list whose entries name their module as module: 'x'. */
const LISTS = ['routes/table.ts', 'modules/settings/handlers.ts'];

/** Every check of a file: { checks: [{ key, at }], unread: [text] }, unread sorted, one entry for each place. */
export function nodeChecksIn(file, source, read = readCode(source)) {
    const { text, code } = read;
    const checks = [], unread = [];
    const add = (key, at) => void checks.push({ key, at });
    const show = (from, to) => void unread.push(text.slice(from, to).replace(/\s+/g, ' ').trim());
    const literal = (from, to) => text.slice(from, to).match(/^(['"`])([\w-]+)\1$/)?.[2];

    const takes = HELPERS[file]?.takes ?? [];
    for (const { name, at, args, end } of callsOf(code, [...Object.keys(KEY_AT), ...takes])) {
        const arg = args[KEY_AT[name] ?? HELPERS[file].at ?? 0];
        if (name === 'isOn' && args.length === 1) { add('numbers', at); continue; }
        const key = arg && literal(...arg);
        if (key) add(key, at); else show(at, end);
    }

    // The keys a pattern such as { x, y: other, z = false } takes from the map
    const taken = brace => {
        for (const [from, to] of parts(code, brace)) {
            const key = text.slice(from, to).match(/^(['"]?)([\w-]+)\1\s*(?:[:=]|$)/)?.[2];
            if (key) add(key, from); else show(from, to);
        }
    };
    // What is done with the map that ends at `end`: a value is read, or it gets a name; false when neither
    const used = (at, end) => {
        const index = code.slice(end).match(/^\s*!?\s*(?:\?\.\s*)?\[/);
        if (index) {
            const close = closing(code, end + index[0].length - 1);
            const key = literal(...(parts(code, end + index[0].length - 1)[0] ?? [end, end]));
            if (key) add(key, at); else show(at, close);
            return true;
        }
        const member = code.slice(end).match(/^\s*!?\s*\??\.\s*(\w+)\b(?!\s*\()/);
        if (member) add(member[1], at);
        return member !== null;
    };
    // The code of the statement before `at`, from the last ; on
    const before = at => code.slice(code.lastIndexOf(';', at - 1) + 1, at);
    const named = (declared, at, end) => {
        const [, word, name] = declared;
        if (name.startsWith('{')) taken(at - before(at).length + declared.index + word.length);
        else if (name !== 'modules') show(at, end);
    };

    // Whether the { } around the span is a pattern, not an object: a bracket around it is followed by = or =>, is a parameter
    // with its type, belongs to a for ... of, or holds the parameters of a function or method
    const inPattern = (at, end) => [...code.slice(0, at).matchAll(/[({]/g)].some(({ index: open }) => {
        const to = closing(code, open);
        if (to <= end) return false;
        const [head, tail] = [code.slice(0, open), code.slice(to)];
        if (/^\s*(?::[^=;(){}]*)?=(?!=)/.test(tail)) return true;
        if (code[open] === '{') return /^\s+of\b/.test(tail) || (/[(,]\s*$/.test(head) && /^\s*:/.test(tail));
        return /\bfunction\b[^(){}]*$/.test(head) || (/^\s*\{/.test(tail) && !/\b(?:if|for|while|switch|catch)\s*$/.test(head));
    });

    for (const { at, end } of callsOf(code, ['enabledMap'])) {
        if (used(at, end)) continue;
        if (/\bmodules\s*:\s*(?:\w+\.)?$/.test(before(at))) continue;
        const declared = before(at).match(/(\b(?:const|let|var)\s+)(\{[^{}]*\}|\w+)(?:\s*:[^=;]*)?\s*=(?![=>])[^;]*$/);
        if (declared) named(declared, at, end); else show(at, end);
    }
    for (const m of code.matchAll(/(?<![\w$])modules(?![\w$])/g)) {
        const [at, end] = [m.index, m.index + m[0].length];
        if (used(at, end)) continue;
        const inner = code.slice(end).match(/^\s*:\s*\{/);
        if (inner) {
            if (inPattern(at, end)) taken(end + inner[0].length - 1);
            continue;
        }
        const other = code.slice(end).match(/^\s*:\s*(\w+)\s*(?:[,}]|=(?!>))/); // { modules: on } in a pattern gives it another name
        if (other && !['modules', 'ModuleMap'].includes(other[1]) && inPattern(at, end)) show(at, end + other[0].length - 1);
        const declared = before(at).match(/(\b(?:const|let|var)\s+)(\{[^{}]*\}|\w+)(?:\s*:[^=;]*)?\s*=\s*[\w.?!]*$/);
        const given = before(at).match(/(\w+)\s*[:=]\s*[\w.?!]*$/); // on = ctx.modules, { on: ctx.modules }
        if (!/^\s*!?\s*(?:[;,)}\]]|\n|$|\?\?|as\b)/.test(code.slice(end))) continue;
        if (declared) named(declared, at, end); else if (given && given[1] !== 'modules') show(at - given[0].length, end);
    }
    // A parameter of the map's type: with another name, or taken apart
    const mapType = /(\{[^{}]*\}|\b\w+)\s*\??\s*:\s*(?:ModuleMap\b|(?:Readonly<\s*)?Record<\s*string\s*,\s*boolean\s*>(?:\s*>)?)/g;
    for (const m of code.matchAll(mapType)) {
        if (m[1].startsWith('{')) taken(m.index);
        else if (m[1] !== 'modules') show(m.index, m.index + m[0].length);
    }
    // ctx['modules'], and the type PageContext['modules'] of anything but `modules`
    for (const m of text.matchAll(/(?<!\bmodules\??\s*:\s*\w+)\[\s*(['"`])modules\1\s*\]/g)) show(m.index, m.index + m[0].length);
    // One of the functions handed on or imported under another name
    for (const m of code.matchAll(/(?<![\w$])(?:isOn|moduleRefused|enabledMap)(?![\w$])(?!\s*(?:<[^()]*?>)?\s*\()/g)) {
        const line = before(m.index);
        const after = code.slice(m.index + m[0].length);
        const definition = /\bconst\s+$/.test(line) && /^\s*=/.test(after);
        const listed = /^\s*(?:import|export)\b[^=]*\{[^}]*$/.test(line) && !/^\s+as\b/.test(after);
        if (!definition && !listed) show(m.index, m.index + m[0].length + (after.match(/^\s+as\s+\w+/)?.[0].length ?? 0));
    }

    for (const m of text.matchAll(/['"`]module\.([\w-]+)\.enabled['"`]/g)) add(m[1], m.index);
    for (const m of text.matchAll(/`module\.\$\{[^`]*`|['"`]module\.['"`]\s*\+/g)) show(m.index, m.index + m[0].length);
    if (LISTS.includes(file)) for (const m of text.matchAll(/\bmodule: '([\w-]+)'/g)) add(m[1], m.index);
    return { checks, unread: unread.sort() };
}

/**
 * The checks a file makes for its routes: { tied: [{ key, route }], loose: [key] }. A route has a check that is in its
 * registration or in a function or constant of the file that it uses, also through another one. `routes` are the rows of
 * the file, { method, path }; loose is what none of them reaches.
 */
export function nodeRouteChecks(file, source, routes) {
    const read = readCode(source);
    const { checks } = nodeChecksIn(file, source, read);
    if (checks.length === 0 || routes.length === 0) return { tied: [], loose: [] };
    const defined = definitions(read.code);
    const tied = new Map(), reached = new Set();
    for (const row of routes)
        for (const [at, end] of registrations(read, row))
            for (const [from, to] of reach(read.code, defined, at, end))
                for (const check of checks.filter(c => from <= c.at && c.at < to)) {
                    const route = `${row.method} ${row.path}`;
                    tied.set(`${check.key} ${route}`, { key: check.key, route });
                    reached.add(check);
                }
    return { tied: [...tied.values()], loose: [...new Set(checks.filter(c => !reached.has(c)).map(c => c.key))].sort() };
}

function files(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? (e.name === 'migrations' ? [] : files(join(dir, e.name))) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

/**
 * scanNodeChecks(rows): { found: { module: [files] }, unread: { file: [text] }, routes: [{ key, route, file }],
 * loose: [{ key, file }] }, the files relative to server/src and sorted; rows are contractRows of server/src/routes.
 */
export function scanNodeChecks(rows) {
    const found = {}, unread = {}, routes = [], loose = [];
    for (const file of files(SRC).map(path => relative(SRC, path)).filter(file => !isBrowserScript(file)).sort()) {
        const source = readFileSync(join(SRC, file), 'utf8');
        const all = nodeChecksIn(file, source);
        for (const key of new Set(all.checks.map(c => c.key))) (found[key] ??= []).push(file);
        if (all.unread.length > 0) unread[file] = all.unread;
        const own = nodeRouteChecks(file, source, rows.filter(r => r.handler === file && r.method !== 'HEAD'));
        routes.push(...own.tied.map(t => ({ ...t, file })));
        loose.push(...own.loose.map(key => ({ key, file })));
    }
    return { found, unread, routes, loose };
}
