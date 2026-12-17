// stock-writes.mjs: finds every .NET write to the stock tables that does not run inside StockTransaction.RunAsync (#65).
// Node may only write these tables once every .NET write to them waits for the same database lock (BEGIN IMMEDIATE,
// which RunAsync takes). Run it by hand to see the list: node tests/shared-db/stock-writes.mjs
//
// How it works, on the C# source with comments and strings blanked out:
// 1. A write method is a method of a repository (src/*/Repositories) that saves (SaveChanges, ExecuteUpdate,
//    ExecuteDelete, ExecuteSql) and names a stock table.
// 2. Every call of a write method, through a variable or parameter of the repository's interface or class (also one
//    from GetRequiredService<T>() or new), must lie inside the parentheses of RunAsync or RunBatchAsync on an
//    IStockTransaction, or inside a private or internal helper whose every call lies there (followed through helpers).
//    A name is looked up in the method (or the route) first, then in the class. When it has more than one type there,
//    the call is reported with every type that writes, as outside.
// 3. Outside the repositories, a save next to a stock table or its entity (Set<T>(), new T { }) in the same method or
//    route (the database set up, a restore, an endpoint that uses the context itself) is also reported.
// Each finding has a key "file :: member :: write"; tests/shared-db/stock-writes-allowed.json lists those allowed, with
// the reason, and stock-writes.test.mjs fails on any other.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// The stock group of #65 ("Data"): the tables Node takes over together. InventoryItems because an EF update writes
// every column, the counters too.
export const stockTables = ['InventoryItems', 'CheckoutRecords', 'KitCheckouts', 'KitConsumableAllocations',
    'MaintenanceVisits', 'StockMovements', 'NumberTemplates', 'ScanRequests', 'Locations', 'Clients'];
// Their entities, for a write that names only the type: db.Set<StockMovement>(), new Location { } with Add.
export const stockEntities = ['InventoryItem', 'ConsumableItem', 'ReusableItem', 'KitItem', 'CheckoutRecord',
    'KitCheckout', 'KitConsumableAllocation', 'MaintenanceVisit', 'StockMovement', 'NumberTemplate', 'ScanRequest',
    'Location', 'Client'];
const tablePattern = new RegExp(`\\b(${[...stockTables, ...stockEntities].join('|')})\\b`);
const saves = /\b(SaveChanges|ExecuteUpdate|ExecuteDelete|ExecuteSql\w*|ExecuteNonQuery|BackupDatabase)\w*\s*\(/g;
const repositorySaves = /\b(SaveChanges|ExecuteUpdate|ExecuteDelete|ExecuteSql)\w*\s*\(/;

// Replaces comments and the content of strings and chars with spaces, so that offsets and lines stay the same.
export function blank(src) {
    let out = '';
    let i = 0;
    const keep = s => { out += s.replace(/[^\n]/g, ' '); };
    while (i < src.length) {
        const c = src[i], next = src[i + 1];
        if (c === '/' && next === '/') { const end = src.indexOf('\n', i); const e = end < 0 ? src.length : end; keep(src.slice(i, e)); i = e; }
        else if (c === '/' && next === '*') { const e = src.indexOf('*/', i + 2) + 2 || src.length; keep(src.slice(i, e)); i = e; }
        else if (src.startsWith('"""', i)) { const e = src.indexOf('"""', i + 3) + 3; out += '"'; keep(src.slice(i + 1, e - 1)); out += '"'; i = e; }
        else if (c === '"' || (c === '@' && next === '"') || (c === '$' && (next === '"' || (next === '@' && src[i + 2] === '"')))) {
            const verbatim = src.slice(i, i + 3).includes('@');
            let j = src.indexOf('"', i) + 1;
            while (j < src.length) {
                if (!verbatim && src[j] === '\\') { j += 2; continue; }
                if (src[j] === '"') { if (verbatim && src[j + 1] === '"') { j += 2; continue; } break; }
                j++;
            }
            const start = src.indexOf('"', i);
            out += src.slice(i, start + 1); keep(src.slice(start + 1, j)); out += '"'; i = j + 1;
        }
        else if (c === '\'' && /^'(\\.[^']*|[^'\\])'/.test(src.slice(i, i + 8))) { const e = src.indexOf('\'', i + 2) + 1; out += '\''; keep(src.slice(i + 1, e - 1)); out += '\''; i = e; }
        else { out += c; i++; }
    }
    return out;
}

// The offset of the parenthesis that closes the one at `open`.
function closing(code, open) {
    let depth = 0;
    for (let i = open; i < code.length; i++) {
        if (code[i] === '(') depth++;
        else if (code[i] === ')' && --depth === 0) return i;
    }
    return code.length;
}

const lineOf = (code, at) => code.slice(0, at).split('\n').length;
const memberHeader = /^[ \t]*(?:\[[^\]\n]*\][ \t]*)*((?:(?:public|private|protected|internal|static|async|override|virtual|sealed|new|partial|unsafe|extern)\s+)+)[\w<>\[\],.?() ]*?\b(\w+)\s*(?:<[\w, ]*>)?\s*\(/gm;

// The offset after the body of a member whose parameter list opens at `open`: its { } block or its => expression.
function bodyEnd(code, open) {
    let depth = 0;
    for (let i = closing(code, open) + 1; i < code.length; i++) {
        const c = code[i];
        if (depth === 0 && c === ';') return i + 1; // abstract, extern, or the end of => ...;
        if (c === '(' || c === '[' || (c === '{' && depth > 0)) depth++;
        else if (c === ')' || c === ']' || (c === '}' && depth > 0)) depth--;
        else if (c === '{') {
            for (let d = 0, j = i; j < code.length; j++) {
                if (code[j] === '{') d++;
                else if (code[j] === '}' && --d === 0) return j + 1;
            }
            return code.length;
        }
        else if (c === '}') return i; // the end of the class: no body found
    }
    return code.length;
}

// Methods and constructors of a file: name, whether only this class (or this assembly) can call it, its offset and the
// offset after its body.
function members(code) {
    const list = [];
    for (const m of code.matchAll(memberHeader)) {
        if (/\b(class|record|struct|interface|enum|delegate)\b/.test(m[0]) || /=\s*$/.test(m[0].split('(')[0])) continue;
        list.push({ name: m[2], hidden: /\b(private|internal)\b/.test(m[1]) && !/\bpublic\b/.test(m[1]), at: m.index,
            end: bodyEnd(code, m.index + m[0].length - 1) });
    }
    return list;
}

const enclosing = (list, at) => list.filter(m => m.at <= at).at(-1);

// Declarations of variables, parameters and fields: { name, type, at }. The type is the last part of a dotted name.
const lastPart = type => type.split('.').at(-1).trim();
function declarations(code) {
    const list = [];
    const add = (name, type, at) => list.push({ name, type: lastPart(type), at });
    for (const m of code.matchAll(/\b([A-Z]\w*)\??\s+(\w+)(?=\s*[;,)=]|\s+in\b)/g)) add(m[2], m[1], m.index);
    const named = String.raw`((?:\w+\s*\.\s*)*\w+)`;
    // var repo = sp.GetRequiredService<IFoo>(); var repo = (IFoo)sp.GetService(typeof(IFoo)); var repo = new Foo(...)
    for (const m of code.matchAll(new RegExp(String.raw`\bvar\s+(\w+)\s*=\s*[^;]*?\bGet(?:Required)?Service\s*<\s*${named}\s*>\s*\(\s*\)\s*;`, 'g')))
        add(m[1], m[2], m.index);
    for (const m of code.matchAll(new RegExp(String.raw`\bvar\s+(\w+)\s*=\s*\(\s*${named}\s*\)`, 'g'))) add(m[1], m[2], m.index);
    for (const m of code.matchAll(new RegExp(String.raw`\bvar\s+(\w+)\s*=\s*new\s+${named}\s*\(`, 'g'))) add(m[1], m[2], m.index);
    return list;
}

const routeStart = /\.Map(?:Get|Post|Put|Patch|Delete|Methods)\s*\(/g;

// The types a name can have at `at`: declared in the innermost method around it (from the route on, in a method that
// maps routes), else in the next one out, else outside every method (fields, parameters of a primary constructor).
function typesOf(f, name, at) {
    f.decls ??= declarations(f.code);
    f.members ??= members(f.code);
    const list = f.decls.filter(d => d.name === name);
    if (list.length === 0) return [];
    const unique = found => [...new Set(found.map(d => d.type))];
    for (const m of f.members.filter(m => m.at <= at && at < m.end).reverse()) {
        const route = [...f.code.slice(m.at, at).matchAll(routeStart)].at(-1);
        const from = m.at + (route?.index ?? 0);
        const found = list.filter(d => d.at >= from && d.at < at);
        if (found.length > 0) return unique(found);
    }
    return unique(list.filter(d => !f.members.some(m => m.at <= d.at && d.at < m.end)));
}

// The calls of a file on something with a known type: { at, open, method, types }, open at the parenthesis. Through a variable (x.M( or x?.M( ), or
// straight on GetRequiredService<T>() or new T(...).
function calls(f) {
    if (f.calls) return f.calls;
    const list = [];
    const generic = String.raw`\s*(?:<[^>()]*>)?\s*\(`;
    for (const c of f.code.matchAll(new RegExp(String.raw`\b(\w+)\s*\??\.\s*(\w+)${generic}`, 'g')))
        list.push({ at: c.index, open: c.index + c[0].length - 1, method: c[2], types: typesOf(f, c[1], c.index) });
    for (const c of f.code.matchAll(new RegExp(String.raw`\bGet(?:Required)?Service\s*<\s*((?:\w+\s*\.\s*)*\w+)\s*>\s*\(\s*\)\s*\??\.\s*(\w+)${generic}`, 'g')))
        list.push({ at: c.index, open: c.index + c[0].length - 1, method: c[2], types: [lastPart(c[1])] });
    for (const c of f.code.matchAll(new RegExp(String.raw`\bnew\s+((?:\w+\s*\.\s*)*\w+)\s*\([^()]*\)\s*\.\s*(\w+)${generic}`, 'g')))
        list.push({ at: c.index, open: c.index + c[0].length - 1, method: c[2], types: [lastPart(c[1])] });
    return f.calls = list;
}

function scan(root) {
    const files = [];
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (['bin', 'obj', 'wwwroot', 'node_modules'].includes(entry.name)) continue;
            const path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (entry.name.endsWith('.cs')) {
                const raw = readFileSync(path, 'utf8');
                files.push({ file: relative(root, path).split('\\').join('/'), raw, code: blank(raw) });
            }
        }
    };
    walk(join(root, 'src'));
    return files;
}

// The write methods of the repositories: interface and class name -> { cls, names }.
function writeMethods(files) {
    const found = new Map();
    for (const f of files.filter(f => f.file.includes('/Repositories/'))) {
        const cls = f.code.match(/\bclass\s+(\w+)/)?.[1];
        if (!cls) continue;
        const list = members(f.code);
        list.forEach((m, i) => {
            const end = list[i + 1]?.at ?? f.code.length;
            if (!repositorySaves.test(f.code.slice(m.at, end)) || !tablePattern.test(f.raw.slice(m.at, end))) return;
            const entry = found.get(cls) ?? { cls, names: new Set() };
            entry.names.add(m.name);
            found.set(cls, entry).set(`I${cls}`, entry);
        });
    }
    return found;
}

// The parts of a file inside RunAsync( ... ) or RunBatchAsync( ... ) of an IStockTransaction.
function guarded(f) {
    const spans = [];
    for (const c of calls(f)) {
        if (!/^Run(Batch)?Async$/.test(c.method) || c.types.length !== 1 || !/^I?StockTransaction$/.test(c.types[0])) continue;
        spans.push([c.open, closing(f.code, c.open)]);
    }
    return at => spans.some(([a, b]) => a < at && at < b);
}

// Whether the code at `at` in file f only runs inside a stock transaction: it lies inside RunAsync( ... ), or every call
// of its method does. A private or internal method is looked for in its own file and as Class.Method elsewhere, a public
// one through variables of the class or its interface (I + class name), as the app gets its services. A public method
// that nobody calls that way counts as outside, and so does a call through a name with more than one type.
function makeInside(files) {
    const memo = new Map();
    const inside = (f, at, seen = new Set()) => {
        f.guard ??= guarded(f);
        if (f.guard(at)) return true;
        f.members ??= members(f.code);
        const m = enclosing(f.members, at);
        if (!m) return false;
        const key = `${f.file}:${m.at}`;
        if (memo.has(key)) return memo.get(key);
        if (seen.has(key)) return true; // a method that calls itself adds no new caller
        seen.add(key);
        const cls = f.code.slice(0, m.at).match(/\bclass\s+(\w+)/g)?.at(-1)?.split(/\s+/)[1];
        const callers = [];
        for (const g of files) {
            g.members ??= members(g.code);
            const headers = g.members.map(h => [h.at, g.code.indexOf('(', h.at)]);
            const declaration = at => headers.some(([a, b]) => at >= a && at <= b);
            if (!m.hidden) {
                for (const c of calls(g)) {
                    if (c.method !== m.name || declaration(c.at) || !c.types.some(t => t === cls || t === `I${cls}`)) continue;
                    callers.push([g, c.at, c.types.length > 1]);
                }
                continue;
            }
            const pattern = g === f ? new RegExp(`(?<![\\w.])${m.name}\\s*(?:<[^>()]*>)?\\s*\\(|\\bthis\\s*\\.\\s*${m.name}\\s*\\(`, 'g')
                : new RegExp(`\\b${cls}\\s*\\.\\s*${m.name}\\s*\\(`, 'g');
            for (const c of g.code.matchAll(pattern)) if (!declaration(c.index)) callers.push([g, c.index, false]);
        }
        const result = callers.length > 0 && callers.every(([g, c, ambiguous]) => !ambiguous && inside(g, c, seen));
        memo.set(key, result);
        return result;
    };
    return inside;
}

// The label of a place: the route of an endpoint in Program.cs and the like, otherwise the member.
function label(f, at) {
    f.members ??= members(f.code);
    const m = enclosing(f.members, at);
    const before = f.raw.slice(m?.at ?? 0, at);
    const route = [...before.matchAll(/\.Map(?:Get|Post|Put|Patch|Delete|Methods)\s*\(\s*"([^"]+)"/g)].at(-1);
    return route ? `${route[1]}` : (m?.name ?? '(top)');
}

// Every write to a stock table that .NET can make: { key, file, line, member, write, inside }. `inside` is true when it
// only runs inside a stock transaction. The places of a file that share a key are reported once, at the first.
export function findStockWrites(root) {
    const files = scan(root);
    const methods = writeMethods(files);
    const inside = makeInside(files);
    const results = new Map();
    const add = (f, at, write, outside = false) => {
        const key = `${f.file} :: ${label(f, at)} :: ${write}`;
        const ok = !outside && inside(f, at);
        const known = results.get(key);
        if (known) known.inside &&= ok;
        else results.set(key, { key, file: f.file, line: lineOf(f.code, at), member: label(f, at), write, inside: ok });
    };
    for (const f of files) {
        if (f.file.includes('/Repositories/')) continue;
        for (const c of calls(f)) {
            const writes = c.types.map(t => methods.get(t)).filter(w => w?.names.has(c.method));
            // A name with more than one type here: each type that writes is reported, as outside
            const note = c.types.length > 1 ? ` (the name has ${c.types.length} types here)` : '';
            for (const w of new Set(writes)) add(f, c.at, `${w.cls}.${c.method}${note}`, note !== '');
        }
        f.members ??= members(f.code);
        for (const s of f.code.matchAll(saves)) {
            // From the start of the route or member to the end of the save: does it name a stock table? A copy of
            // pages (BackupDatabase) writes all of them.
            const m = enclosing(f.members, s.index);
            const before = f.raw.slice(m?.at ?? 0, s.index);
            const route = [...before.matchAll(/\.Map(?:Get|Post|Put|Patch|Delete|Methods)\s*\(/g)].at(-1);
            const from = route ? (m?.at ?? 0) + route.index : (m?.at ?? 0);
            const end = closing(f.code, s.index + s[0].length - 1);
            if (s[1] === 'BackupDatabase' || tablePattern.test(f.raw.slice(from, end))) add(f, s.index, s[1]);
        }
    }
    return [...results.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

// The repository methods that count as stock writes, for the report.
export const stockWriteMethods = root => writeMethods(scan(root));

if (import.meta.url === `file://${process.argv[1]}`) {
    const root = new URL('../../', import.meta.url).pathname;
    const all = findStockWrites(root);
    if (process.argv[2] === '--all') for (const w of all) console.log(`${w.inside ? 'inside ' : 'OUTSIDE'}  ${w.file}:${w.line}  ${w.member}  ${w.write}`);
    else for (const w of all.filter(w => !w.inside)) console.log(`${w.file}:${w.line}  ${w.member}  ${w.write}`);
    const methods = [...new Set(stockWriteMethods(root).values())].reduce((n, w) => n + w.names.size, 0);
    console.log(`${methods} repository methods write stock tables; ${all.length} places write, ${all.filter(w => !w.inside).length} of them outside a stock transaction`);
}
