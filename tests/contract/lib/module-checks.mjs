// Where the C# code asks whether a module is on, found by reading the source (no server, no build). Used by the gate
// in modules.test.mjs, which compares the result with modules.json, so that a new module check cannot go without a case
// that runs with the module off.
//
// A check is one of:
//   IsEnabledAsync("x")                 IModuleRegistry (handlers, page models, services, views)
//   IsModuleEnabled("x")                the Settings page's view
//   map["x"], map.TryGetValue("x"       a value of GetEnabledMapAsync() (only in a file that calls it)
//   ...ModuleKey]                       the layout's check of the numbers module
//   numbers.IsOnAsync(), await IsOnAsync() in NumberTemplateService: the numbers module's own switch
//
// Each check is given an owner, "<file>: <owner>", with the file relative to src/:
//   - in a file that maps minimal API routes, the route of the nearest Map call before it ("GET /api/sds"), with the
//     prefix of its MapGroup; before the first Map call, the enclosing method as below
//   - in other C# files, the method it is in ("OnGetExportJobsCsvAsync")
//   - in a view (.cshtml), "view"
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = new URL('../../../src/', import.meta.url).pathname;

function files(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const path = join(dir, e.name);
        if (e.isDirectory()) return ['bin', 'obj'].includes(e.name) ? [] : files(path);
        return /\.(cs|cshtml)$/.test(e.name) ? [path] : [];
    });
}

// Every module check in one file's text: [{ module, at }], at = index in the text.
export function checksIn(text, modules) {
    const found = [];
    const add = (re, module) => {
        for (const m of text.matchAll(re)) found.push({ module: module ?? m[1], at: m.index });
    };
    add(/IsEnabledAsync\("(\w+)"\)/g);
    add(/IsModuleEnabled\("(\w+)"\)/g);
    if (text.includes('GetEnabledMapAsync()')) {
        const keys = modules.join('|');
        add(new RegExp(`\\w\\["(${keys})"\\]`, 'g'));
        add(new RegExp(`TryGetValue\\("(${keys})"`, 'g'));
    }
    add(/NumberTemplateService\.ModuleKey\]/g, 'numbers');
    add(/\b_?numbers\.IsOnAsync\(\)/g, 'numbers');
    if (/ModuleKey = "numbers"/.test(text)) add(/await IsOnAsync\(\)/g, 'numbers');
    return found.sort((a, b) => a.at - b.at);
}

// A method declaration that starts with an access modifier or "static" (a local function starts with neither and
// belongs to the method around it).
const METHOD = /^[ \t]*(?:(?:public|private|protected|internal|static)\s+)+(?:(?:async|override|virtual|sealed|new)\s+)*[\w<>[\]?,.() ]*?\b(\w+)\s*\(/gm;
const MAP = /\b(\w+)\.Map(Get|Post|Put|Delete)\(\s*"([^"]*)"/g;

const lastBefore = (re, text, at) => {
    let last = null;
    for (const m of text.matchAll(re)) {
        if (m.index > at) break;
        last = m;
    }
    return last;
};

// The owner of a check at `at` in the file `file` (relative to src/), see the head of this file.
export function ownerOf(file, text, at) {
    if (file.endsWith('.cshtml')) return 'view';
    const map = lastBefore(MAP, text, at);
    if (map) {
        const [, builder, verb, path] = map;
        const group = builder === 'endpoints' ? null
            : text.match(new RegExp(`\\b${builder}\\s*=\\s*\\w+\\.MapGroup\\(\\s*"([^"]*)"`))?.[1];
        return `${verb.toUpperCase()} ${group ?? ''}${path}`;
    }
    return lastBefore(METHOD, text, at)?.[1] ?? 'file';
}

// scanChecks(modules): { module: ["<file>: <owner>", ...] } for every module with a check, owners sorted and once each.
export function scanChecks(modules) {
    const result = {};
    for (const path of files(SRC)) {
        const text = readFileSync(path, 'utf8');
        const file = relative(SRC, path).split('\\').join('/');
        for (const { module, at } of checksIn(text, modules))
            (result[module] ??= new Set()).add(`${file}: ${ownerOf(file, text, at)}`);
    }
    return Object.fromEntries(Object.entries(result).map(([m, owners]) => [m, [...owners].sort()]));
}

// pageRoute(owner): the route of a page handler owner such as "InventoryStore.App/Pages/Reports/Index.cshtml.cs:
// OnGetExportJobsCsvAsync" ("GET /Reports?handler=ExportJobsCsv"; OnGetAsync is "GET /Reports"), the route of a
// minimal API owner as it is, or null for any other owner (a helper, a service, a view, a filter).
export function routeOf(owner) {
    const [file, name] = owner.split(': ');
    if (/^(GET|POST|PUT|DELETE) \//.test(name)) return name;
    const page = file.match(/^InventoryStore\.App\/Pages\/(.+)\.cshtml\.cs$/)?.[1];
    const handler = name.match(/^On(Get|Post)(\w*?)(Async)?$/);
    if (!page || !handler) return null;
    const path = `/${page}`.replace(/\/Index$/, '') || '/';
    return `${handler[1].toUpperCase()} ${path}${handler[2] ? `?handler=${handler[2]}` : ''}`;
}
