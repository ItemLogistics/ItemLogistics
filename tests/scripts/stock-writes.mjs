// stock-writes.mjs: finds every write of Node to a stock table (#65 step 7e on). A booking writes them inside bookStock
// (server/src/stock/change.ts, BEGIN IMMEDIATE); any other place is listed with its reason in stock-writes-node-allowed.json,
// and stock-writes.test.mjs fails on one that is not. Run it by hand to see the list: node tests/scripts/stock-writes.mjs
//
// It reads every source file (NODE_SOURCE) under server/src (not server/test), its comments blanked and its strings kept
// (the SQL is in them). A write is UPDATE [OR <word>], INSERT [OR <word>] INTO, REPLACE INTO or DELETE FROM, in any letter
// case as SQLite reads them, followed by a stock table (any letter case; bare or quoted with "", [ ] or ``, the quotes also
// escaped; after a schema such as main.), or by ${ (a table from a variable, reported as <dynamic>; with the keyword in
// lower case only when SQL follows, as "update ${x}" is also English). insertMany(db, 'Table', ...) of db/db.ts is an INSERT too. Its key is "<file> :: <table> :: <keyword>", the
// table and keyword as stockTables and SQL write them, an UPDATE with its SET columns sorted ("UPDATE(VendorId)"; a column
// from a variable, or a clause not known to its end, is <dynamic>), so the same file writing another column later is a new
// key. The bookings of server/src/stock/ and of the modules in BOOKING_FOLDERS need no entry (booked).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// The stock group of #65 ("Data"): the tables a booking writes together.
export const stockTables = ['InventoryItems', 'CheckoutRecords', 'KitCheckouts', 'KitConsumableAllocations',
    'MaintenanceVisits', 'StockMovements', 'NumberTemplates', 'ScanRequests', 'Locations', 'Clients',
    'CheckPlaces', 'CheckRecords', 'ItemUnits', 'ClientMachines', 'PreparedOrders', 'PreparedRecords', 'PreparedConsumables',
    'ClientServices', 'SoftwareEntries', 'DeviceSoftware', 'Seals'];

const lineOf = (code, at) => code.slice(0, at).split('\n').length;

// Replaces // and /* */ comments of TypeScript with spaces, keeping strings, template literals (with ${ } inside) and
// regular expressions as they are, and every offset and line. strings, when given, gets the span of each string,
// template literal and regular expression: [start, end, quote], end after the closing quote (a template's span holds its
// ${ } parts).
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
        if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$|return$/.test(last)) { const e = quoted('/'); strings.push([i, e, '/']); out += src.slice(i, e); i = e; last = '/'; continue; }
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
// A write and its table: one of those asked for (group 2), or a table from code (group 3): ${...} in a template, or the string
// ends and + joins the table on ('UPDATE ' + t, 'DELETE FROM "' + t + '"')
const writeTo = tables => new RegExp(String.raw`\b(UPDATE(?:${gap}OR${gap}\w+)?|INSERT(?:${gap}OR${gap}\w+)?${gap}INTO|REPLACE${gap}INTO|DELETE${gap}FROM)`
    + String.raw`(?:${gap}(?:${quotedName(String.raw`\w+`)}\s*\.\s*)?(?:(${quotedName(`(?:${tables.join('|')})`)})|(\$\{))`
    + String.raw`|(?:${gap})?(["[\x60]?['"\x60]\s*\+))`, 'gi');
// insertMany(db, 'Table', ...) of server/src/db/db.ts, which adds many rows: with the bracket when it is called (group 1). Its table is
// written out there, else it is <dynamic>, as it is when the function is handed on or gets another name
const manyRows = /(?<!function\s+)\binsertMany\b(\s*\()?/g;
const IMPORTS = /^(?:import|export)\b[^;'"]*from\s*'[^']*'/gm;
// Its own statement, which has the table of whoever calls it
const OPENER = 'server/src/db/db.ts', ownStatement = /\bfunction\s+insertMany\b[\s\S]*?\n\}/;
function tableOfMany(code, start) {
    let depth = 0, i = start;
    for (; i < code.length && (depth > 0 || code[i] !== ',') && depth >= 0; i++) depth += '([{'.includes(code[i]) ? 1 : ')]}'.includes(code[i]) ? -1 : 0;
    return code.slice(i).match(/^,\s*(['"\x60])(\w+)\1\s*,/)?.[2];
}
// The rest of an UPDATE up to its SET (after the table, an alias may come)
const setAfter = new RegExp(String.raw`^(?:\$\{[^}]*\}|(?!${space})[^\s])*${space}+SET${space}+`, 'i');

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

// The folders with bookings, and how a file in them names change.ts: the core, and the modules with stock rules of their own
const changeOfModule = /'\.\.\/\.\.\/stock\/change\.ts'/;
export const BOOKING_FOLDERS = {
    'server/src/stock/': /'(?:\.\/|(?:\.\.\/)+)change\.ts'/,
    'server/src/modules/kits/': changeOfModule,
    'server/src/modules/maintenance/': changeOfModule,
    'server/src/modules/numbers/': changeOfModule,
};

// Whether the code at `at` of a file in one of them lies in a top-level function whose first parameter is a
// StockChange of change.ts (#65 step 10a). Only bookStock makes one, inside BEGIN IMMEDIATE, so such a write needs no
// entry. Read by the layout of the source: the last line before it that starts in the first column (a line that starts
// with ")" goes on with a signature) must be the function's; anything else counts as not booked.
const takesChange = /^(?:export\s+)?(?:async\s+)?function\s+\w+\s*(?:<[^()]*>)?\(\s*\w+\s*:\s*StockChange\s*[,)]/;
const importsChange = /^import\s+(?:type\s+)?\{[^}]*\bStockChange\b(?!\s+as\b)[^}]*\}\s+from\s+('[^']+')/m;
function booked(file, code, at) {
    const from = Object.entries(BOOKING_FOLDERS).find(([folder]) => file.startsWith(folder))?.[1];
    if (from === undefined || !from.test(code.match(importsChange)?.[1] ?? '')) return false;
    const start = [...code.slice(0, at).matchAll(/^[^\s)]/gm)].at(-1)?.index;
    return start !== undefined && takesChange.test(code.slice(start, at));
}

// Every write of Node to a stock table, or to one of the tables given (audit-writes.mjs): { key, file, line, table, write,
// booked }. Several places of a file with one key are reported once, at the first that is not booked, else at the first.
export function findNodeStockWrites(root, tables = stockTables) {
    const found = new Map(), named = new Map(tables.map(t => [t.toLowerCase(), t])), nodeWrite = writeTo(tables);
    const walk = dir => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(path); continue; }
            if (entry.name.endsWith('.d.ts') || !NODE_SOURCE.test(entry.name)) continue;
            const strings = [];
            const code = blankTsComments(readFileSync(path, 'utf8'), strings);
            const file = relative(root, path).split('\\').join('/');
            const add = (at, table, write) => {
                const key = `${file} :: ${table} :: ${write}`;
                const place = { key, file, line: lineOf(code, at), table, write, booked: booked(file, code, at) };
                if (!found.has(key) || (found.get(key).booked && !place.booked)) found.set(key, place);
            };
            const own = file === OPENER ? code.match(ownStatement) : null;
            for (const m of code.replace(IMPORTS, text => (/\binsertMany\s+as\b/.test(text) ? text : text.replace(/[^\n]/g, ' '))).matchAll(manyRows)) {
                const table = m[1] === undefined ? undefined : tableOfMany(code, m.index + m[0].length);
                if (table === undefined) add(m.index, '<dynamic>', 'INSERT');
                else if (named.has(table.toLowerCase())) add(m.index, named.get(table.toLowerCase()), 'INSERT');
            }
            for (const m of code.matchAll(nodeWrite)) {
                if (own !== null && m.index > own.index && m.index < own.index + own[0].length) continue;
                const keyword = m[1].match(/^\w+/)[0].toUpperCase();
                // "update ${x}" in a message is no SQL: a lower-case UPDATE of a table from code counts only with a SET
                // after it (a statement needs one). Every other dynamic write counts in any letter case.
                if (m[2] === undefined && keyword === 'UPDATE' && m[1] !== m[1].toUpperCase()
                    && !/(?<![.\w$])set\s/i.test(code.slice(m.index + m[0].length, m.index + m[0].length + 300))) continue;
                const table = m[2] === undefined ? '<dynamic>' : named.get(m[2].replace(/[\\"[\]\x60]/g, '').toLowerCase());
                const after = code.slice(m.index + m[0].length).match(setAfter);
                const set = m.index + m[0].length + (after?.[0].length ?? 0);
                // The innermost string or template literal the SET clause starts in
                const span = strings.filter(([start, end]) => start < set && set < end).sort((a, b) => b[0] - a[0])[0];
                const write = keyword === 'UPDATE' && m[2] !== undefined && after ? `UPDATE(${setColumns(code, set, span).join(',')})` : keyword;
                add(m.index, table, write);
            }
        }
    };
    walk(join(root, 'server', 'src'));
    return [...found.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`)
    for (const w of findNodeStockWrites(new URL('../../', import.meta.url).pathname)) console.log(`${w.booked ? 'booked' : 'listed'}  ${w.file}:${w.line}  ${w.key}`);
