// stock-writes.mjs: finds every .NET write to the stock tables that does not run inside StockTransaction.RunAsync (#65).
// Node writes these tables too, so every .NET write to them must wait for the same database lock (BEGIN IMMEDIATE, which
// RunAsync takes). Run it by hand to see the list: node tests/shared-db/stock-writes.mjs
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

// Node (#65 step 7e on): every SQL write of a source file (NODE_SOURCE) under server/src (not server/test) to a stock
// table, found in the source with its comments blanked and its strings kept (the SQL is in them). A write is UPDATE
// [OR <word>], INSERT [OR <word>] INTO, REPLACE INTO or DELETE FROM, in any letter case as SQLite reads them, followed
// by a stock table (any letter case; bare or quoted with "", [ ] or ``, the quotes also escaped; after a schema such as
// main.), or by ${ (a table from a variable, reported as <dynamic>; with the keyword in lower case only when SQL
// follows, as "update ${x}" is also English). Its key is "<file> :: <table> :: <keyword>", the table and keyword as
// stockTables and SQL write them, an UPDATE with its SET columns sorted ("UPDATE(VendorId)"; a column from a variable,
// or a clause not known to its end, is <dynamic>), so the same file writing another column later is a new key.
// tests/shared-db/stock-writes-node-allowed.json lists the keys allowed, with the reason; the bookings of
// server/src/stock/ need no entry (booked).

// Replaces // and /* */ comments of TypeScript with spaces, keeping strings, template literals (with ${ } inside) and
// regular expressions as they are, and every offset and line. strings, when given, gets the span of each string and
// template literal: [start, end, quote], end after the closing quote (a template's span holds its ${ } parts).
export function blankTsComments(src, strings = []) {
    let out = '', i = 0, last = '';
    const braces = []; // per ${ : the depth of { } inside it
    // The end of the string or regular expression that starts at i (a / inside [ ] does not end a regular expression)
    const quoted = (q) => {
        let j = i + 1, inClass = false;
        for (; j < src.length && (src[j] !== q || inClass) && src[j] !== '\n'; j++) {
            if (src[j] === '\\') j++;
            else if (q === '/' && (src[j] === '[' || src[j] === ']')) inClass = src[j] === '[';
        }
        return j + 1;
    };
    let inTemplate = false;
    const templates = []; // the start of each open template literal
    while (i < src.length) {
        const c = src[i], next = src[i + 1];
        if (inTemplate) {
            if (c === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
            if (c === '`') { inTemplate = false; strings.push([templates.pop(), i + 1, '`']); }
            else if (c === '$' && next === '{') { braces.push(0); inTemplate = false; out += '${'; i += 2; last = '{'; continue; }
            out += c; i++; continue;
        }
        if (c === '/' && next === '/') { const e = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i); out += ' '.repeat(e - i); i = e; continue; }
        if (c === '/' && next === '*') { const e = src.indexOf('*/', i + 2) < 0 ? src.length : src.indexOf('*/', i + 2) + 2; out += src.slice(i, e).replace(/[^\n]/g, ' '); i = e; continue; }
        if (c === '"' || c === "'") { const e = quoted(c); strings.push([i, e, c]); out += src.slice(i, e); i = e; last = c; continue; }
        if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$|return$/.test(last)) { const e = quoted('/'); out += src.slice(i, e); i = e; last = '/'; continue; }
        if (c === '`') { inTemplate = true; templates.push(i); out += c; i++; continue; }
        if (c === '{' && braces.length > 0) braces[braces.length - 1]++;
        if (c === '}' && braces.length > 0 && braces[braces.length - 1]-- === 0) { braces.pop(); inTemplate = true; }
        out += c; i++;
        if (!/\s/.test(c)) last = /\w/.test(c) ? (/\w/.test(last.at(-1) ?? '') ? last + c : c) : c;
    }
    return out;
}

// An identifier bare or quoted as SQLite takes it: "x", [x] or `x`, the quotes also escaped as \" in a "..." literal and
// \` in a template (no capture group inside)
const quotedName = name => String.raw`(?:\\?"${name}\\?"|\[${name}\]|\\?\x60${name}\\?\x60|${name}(?![\w$"\]\x60]))`;
// White space between SQL words (also written as \n, \r or \t in a literal), with any SQL comment in it. A -- comment
// ends at a line break only (SQLite reads \r as part of it), real or written \n; \\ and a line continuation do not end it.
const space = String.raw`(?:\s|\\[nrt])`;
const gap = String.raw`(?:${space}|/\*[\s\S]*?\*/|--(?:[^\n\\]|\\[^n])*(?:\n|\\n))+`;
// A write and its table: a stock table (group 2), or a table from code (group 3): ${...} in a template, or the string
// ends and + joins the table on ('UPDATE ' + t, 'DELETE FROM "' + t + '"')
const nodeWrite = new RegExp(String.raw`\b(UPDATE(?:${gap}OR${gap}\w+)?|INSERT(?:${gap}OR${gap}\w+)?${gap}INTO|REPLACE${gap}INTO|DELETE${gap}FROM)`
    + String.raw`(?:${gap}(?:${quotedName(String.raw`\w+`)}\s*\.\s*)?(?:(${quotedName(`(?:${stockTables.join('|')})`)})|(\$\{))`
    + String.raw`|(?:${gap})?(["[\x60]?['"\x60]\s*\+))`, 'gi');
// The rest of an UPDATE up to its SET (after the table, an alias may come)
const setAfter = new RegExp(String.raw`^(?:\$\{[^}]*\}|(?!${space})[^\s])*${space}+SET${space}+`, 'i');
const stockTableNamed = new Map(stockTables.map(t => [t.toLowerCase(), t]));

// The columns of the SET clause that starts at `from`, inside the string or template literal span [start, end, quote]
// of blankTsComments: up to WHERE or ; or the end of the literal, split at the commas outside parentheses, SQL strings
// ('' inside), quoted names and comments, each part's leading name (quoted or not), or <dynamic>. A ${ } part is code
// and is skipped whole. When the literal ends first and + joins more on, or a SQL string or ${ } is not closed, the
// clause is not known to its end: <dynamic> is added, so the key fails the allow-list.
function setColumns(code, from, span) {
    if (span === undefined) return ['<dynamic>'];
    // The literal's text, with the escapes of TypeScript taken out (\' is a SQL quote in a '...' literal, \n a line break
    // that ends a -- comment, \r and the others white space)
    const text = code.slice(from, span[1] - 1).replace(/\\([\s\S])/g, (_, ch) => (ch === 'n' ? '\n' : 'rtvfb0'.includes(ch) ? ' ' : ch));
    const parts = [];
    let depth = 0, start = 0, i = 0, ended = false, open = false;
    const skipTo = (close, after = close.length) => {
        const at = text.indexOf(close, i);
        if (at < 0) { open = true; i = text.length; return; }
        i = at + after;
    };
    while (i < text.length && !ended && !open) {
        const c = text[i];
        if (c === "'") {
            // A SQL string: '' inside it is a quote
            for (i++; ; i += 2) { skipTo("'", 0); if (open || text[i + 1] !== "'") break; }
            i++;
        } else if (c === '"' || c === '\x60') { i++; skipTo(c); }
        else if (c === '[') { i++; skipTo(']'); }
        else if (c === '-' && text[i + 1] === '-') { skipTo('\n'); open = false; }
        else if (c === '/' && text[i + 1] === '*') { i += 2; skipTo('*/'); }
        else if (c === '$' && text[i + 1] === '{' && span[2] === '\x60') {
            let braces = 0;
            for (; i < text.length; i++) if (text[i] === '{') braces++; else if (text[i] === '}' && --braces === 0) break;
            if (i >= text.length) open = true;
            i++;
        } else if (c === '(') { depth++; i++; }
        else if (c === ')') { depth--; i++; }
        else if (c === ',' && depth === 0) { parts.push(text.slice(start, i)); start = ++i; }
        else if (depth === 0 && (c === ';' || /^WHERE\b/i.test(text.slice(i, i + 6)) && !/[\w$]/.test(text[i - 1] ?? ''))) ended = true;
        else i++;
    }
    parts.push(text.slice(start, i));
    const names = parts.map(p => p.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').trim().match(/^["[\x60]?(\w+)["\]\x60]?\s*=/)?.[1] ?? '<dynamic>');
    if (open || (!ended && /^\s*\+/.test(code.slice(span[1])))) names.push('<dynamic>');
    return [...new Set(names)].sort();
}

// The source files of Node the scan reads: TypeScript and JavaScript in each module flavour (not .d.ts declarations)
export const NODE_SOURCE = /\.[cm]?[jt]s$/;

// Whether the code at `at` of a file under server/src/stock/ lies in a top-level function whose first parameter is a
// StockChange of change.ts (#65 step 10a). Only bookStock makes one, inside BEGIN IMMEDIATE, so such a write needs no
// entry. Read by the layout of the source: the last line before it that starts in the first column (a line that starts
// with ")" goes on with a signature) must be the function's; anything else counts as not booked.
const takesChange = /^(?:export\s+)?(?:async\s+)?function\s+\w+\s*(?:<[^()]*>)?\(\s*\w+\s*:\s*StockChange\s*[,)]/;
const importsChange = /^import\s+(?:type\s+)?\{[^}]*\bStockChange\b(?!\s+as\b)[^}]*\}\s+from\s+'(?:\.\/|(?:\.\.\/)+)change\.ts'/m;
function booked(file, code, at) {
    if (!file.startsWith('server/src/stock/') || !importsChange.test(code)) return false;
    const start = [...code.slice(0, at).matchAll(/^[^\s)]/gm)].at(-1)?.index;
    return start !== undefined && takesChange.test(code.slice(start, at));
}

// Every write of Node to a stock table: { key, file, line, table, write, booked }. Several places of a file with one key
// are reported once, at the first that is not booked, else at the first.
export function findNodeStockWrites(root) {
    const found = new Map();
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(path); continue; }
            if (entry.name.endsWith('.d.ts') || !NODE_SOURCE.test(entry.name)) continue;
            const strings = [];
            const code = blankTsComments(readFileSync(path, 'utf8'), strings);
            const file = relative(root, path).split('\\').join('/');
            for (const m of code.matchAll(nodeWrite)) {
                const keyword = m[1].match(/^\w+/)[0].toUpperCase();
                // "update ${x}" in a message is no SQL: a lower-case UPDATE of a table from code counts only with a SET
                // after it (a statement needs one). Every other dynamic write counts in any letter case.
                if (m[2] === undefined && keyword === 'UPDATE' && m[1] !== m[1].toUpperCase()
                    && !/(?<![.\w$])set\s/i.test(code.slice(m.index + m[0].length, m.index + m[0].length + 300))) continue;
                const table = m[2] === undefined ? '<dynamic>' : stockTableNamed.get(m[2].replace(/[\\"[\]\x60]/g, '').toLowerCase());
                const after = code.slice(m.index + m[0].length).match(setAfter);
                const set = m.index + m[0].length + (after?.[0].length ?? 0);
                // The innermost string or template literal the SET clause starts in
                const span = strings.filter(([start, end]) => start < set && set < end).sort((a, b) => b[0] - a[0])[0];
                const write = keyword === 'UPDATE' && m[2] !== undefined && after ? `UPDATE(${setColumns(code, set, span).join(',')})` : keyword;
                const key = `${file} :: ${table} :: ${write}`;
                const place = { key, file, line: lineOf(code, m.index), table, write, booked: booked(file, code, m.index) };
                if (!found.has(key) || (found.get(key).booked && !place.booked)) found.set(key, place);
            }
        }
    };
    walk(join(root, 'server', 'src'));
    return [...found.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const root = new URL('../../', import.meta.url).pathname;
    const all = findStockWrites(root);
    if (process.argv[2] === '--all') for (const w of all) console.log(`${w.inside ? 'inside ' : 'OUTSIDE'}  ${w.file}:${w.line}  ${w.member}  ${w.write}`);
    else for (const w of all.filter(w => !w.inside)) console.log(`${w.file}:${w.line}  ${w.member}  ${w.write}`);
    const methods = [...new Set(stockWriteMethods(root).values())].reduce((n, w) => n + w.names.size, 0);
    console.log(`${methods} repository methods write stock tables; ${all.length} places write, ${all.filter(w => !w.inside).length} of them outside a stock transaction`);
    for (const w of findNodeStockWrites(root)) console.log(`${w.booked ? 'booked' : 'node  '}  ${w.file}:${w.line}  ${w.key}`);
}
