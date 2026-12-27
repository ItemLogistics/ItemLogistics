// sql-texts.mjs: reads every SQL text of the server (#50), for the check that both databases understand it (sql-both.mjs), for the
// translator and for the test that prepares every statement. Run it by hand to see them: node tests/scripts/sql-texts.mjs [file]
//
// readSqlTexts(root) gives these lists:
// - pieces: every string of server/src with SQL in it, as it is written: { file, line, at, text, within }. A ${ } part is ⟨its code⟩.
// - statements: every whole statement: { file, line, at, sql, open, fault, within }. Its parts are put together as the server does it: the
//   code of the strings is run, with constants, functions, imports, loops over fixed lists and what the callers hand over looked up
//   in the source. Where a value decides (a ? b : c, if, &&, ||, ??), or a function has several callers, each text is one entry, also when
//   only a running server knows the value (sql-branches.mjs): both ways are taken. In a text such a value is ⟨its name⟩, and the statement
//   is open: read it by hand. A list of them counts as one with one value. At most MOST ways are tried for one place, first those that turn
//   off once, then twice; cuts names the places that have more: { file, line, at, within }.
//   fault: what SQLite says against it on the tables of schema/sqlite/current.sql, null when it takes it; open ones are not asked. One for
//   the tables PostgreSQL has instead of the indexes of the full-text search (formOf) is asked on such tables.
// within: the names of the functions around it, the innermost first.
//
// Nothing of the server is started: a name is looked up in the text of the source, what comes from node: or a package stays
// unknown, and only the names in GLOBALS are real.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runInThisContext } from 'node:vm';
import { askDecisions, closing, isOpen, nameOf, reading, unknown } from './sql-branches.mjs';
import { blankTsComments } from './stock-writes.mjs';

const GLOBALS = { Array, BigInt, Boolean, Infinity, JSON, Map, Math, NaN, Number, Object, RegExp, Set, String, Symbol, WeakMap, undefined };
const STATEMENT = /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH|PRAGMA|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|CREATE|DROP|ALTER|VACUUM|ATTACH|DETACH|ANALYZE|REINDEX)\b/;
const WORDS = /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|AND|OR|NOT|NULL|IN|EXISTS|CASE|WHEN|JOIN|ORDER BY|GROUP BY|LIMIT|LIKE|PRAGMA|SET|VALUES)\b/;
/** Parameters that are no part of a text, such as db: Db: their callers are not asked. */
const LIVE = /:\s*(readonly\s+)?\w*(Db|DbAccess|Change|Hono|Context|Config|Deps|Options|Texts|Log)\b/;
const MOST = 400, DEEPEST = 25, STEPS = 20_000, WAIT = 60_000, ENOUGH = 50;

/** The source of one file: comments and types blanked, strings found, brackets matched, functions with their parameters. */
class Source {
    constructor(path, text = readFileSync(path, 'utf8')) {
        this.path = path;
        this.text = text;
        const spans = [];
        const { emitWarning } = process;
        process.emitWarning = () => {}; // Node says once that the function is experimental
        try { this.code = blankTsComments(stripTypeScriptTypes(text), spans); } finally { process.emitWarning = emitWarning; }
        spans.sort((a, b) => a[0] - b[0]);
        this.literals = new Map(spans.map(([from, to]) => [from, to]));
        this.strings = spans.filter(([, , quote]) => quote !== '/');
        this.outer = [];
        for (const s of spans) if (this.outer.length === 0 || s[0] >= this.outer.at(-1)[1]) this.outer.push(s);
        let mask = '', end = 0;
        for (const [from, to] of this.outer) { mask += this.code.slice(end, from) + '"'.repeat(to - from); end = to; }
        this.mask = mask + this.code.slice(end);
        this.pair = new Map();
        const open = [];
        for (let i = 0; i < this.mask.length; i++) {
            if ('([{'.includes(this.mask[i])) open.push(i);
            else if (')]}'.includes(this.mask[i])) { const from = open.pop(); this.pair.set(from, i); this.pair.set(i, from); }
        }
        this.seen = new Map();
        this.work = new Map();
        this.functions = this.findFunctions();
        this.declarations = this.findDeclarations();
        this.imports = new Map();
        for (const m of this.mask.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*/g)) {
            const file = /^(['"])(\..*?)\1/.exec(this.code.slice(m.index + m[0].length, m.index + m[0].length + 300))?.[2];
            for (const n of file ? m[1].split(',') : []) { const [there, here] = n.trim().replace(/^type\s+/, '').split(/\s+as\s+/); this.imports.set(here ?? there, [join(dirname(path), file), there]); }
        }
    }

    /** The code from..to as a function of its names, which asks what an unknown value decides. */
    compiled(from, to) {
        const key = `${from} ${to}`;
        if (!this.work.has(key)) this.work.set(key, runInThisContext(`(scope) => { with (scope) { return (${askDecisions(this.code, from, to, this.literals)}\n); } }`));
        return this.work.get(key);
    }

    line(at) { return this.code.slice(0, at).split('\n').length; }
    skip(at, step = 1) { while (/\s/.test(this.mask[at] ?? '')) at += step; return at; }

    /** The end of the expression that starts at `at`: the first of these characters outside brackets, or a bracket that closes. */
    end(at, stops) {
        for (; at < this.mask.length; at++) {
            const c = this.mask[at];
            if ('([{'.includes(c)) at = this.pair.get(at) ?? this.mask.length;
            else if (')]}'.includes(c) || stops.includes(c) && this.mask.slice(at, at + 2) !== '?.' && this.mask.slice(at, at + 2) !== '??' && this.mask[at - 1] !== '?') return at;
        }
        return at;
    }
    /** The parts of a list between two brackets, as [from, to]. */
    parts(from, to) {
        const found = [];
        for (let at = this.skip(from); at < to;) { const e = Math.min(this.end(at, ','), to); if (this.code.slice(at, e).trim() !== '') found.push([at, e]); at = this.skip(e + 1); }
        return found;
    }

    findFunctions() {
        const found = [];
        const add = (name, from, to, after) => {
            const body = this.skip(after);
            const end = this.mask[body] === '{' ? this.pair.get(body) : this.end(body, ',;');
            found.push({ name, from, body, end, params: this.parts(from, to).map(([a, b]) => {
                const equals = /=(?!>)/.exec(this.mask.slice(a, b));
                const e = equals === null ? b : a + equals.index;
                // What the type allows besides a value: an optional parameter is missing, a boolean false, another one null
                const type = this.text.slice(a, e), without = /^\w+\?/.test(type) ? [undefined] : /:.*\bboolean\b/.test(type) ? [false] : /\|\s*null\b/.test(type) ? [null] : [];
                return { pattern: this.code.slice(a, e).trim(), fallback: equals === null ? null : [e + 1, b], without, live: LIVE.test(type), some: /^\w+\s*:\s*(string|number|bigint|boolean)\s*$/.test(type) };
            }) });
        };
        for (const m of this.mask.matchAll(/\bfunction\b\s*\*?\s*(\w*)\s*\(|(?<![.\w$])(\w+)\s*\(/g)) {
            const open = m.index + m[0].length - 1, close = this.pair.get(open);
            if (close === undefined || m[2] !== undefined && (/^(if|for|while|switch|catch|function)$/.test(m[2]) || this.mask[this.skip(close + 1)] !== '{')) continue;
            add(m[1] ?? m[2], open + 1, close, this.mask.indexOf('{', close));
        }
        for (const m of this.mask.matchAll(/=>/g)) {
            const before = this.skip(m.index - 1, -1);
            const list = this.mask[before] === ')';
            const start = list ? this.pair.get(before) : before - /[\w$]*$/.exec(this.mask.slice(0, before + 1))[0].length + 1;
            const name = /(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?$/.exec(this.mask.slice(Math.max(0, start - 200), start))?.[1] ?? '';
            add(name, list ? start + 1 : start, list ? before : before + 1, m.index + 2);
        }
        return found;
    }
    /** The functions around a place, the innermost first. */
    around(at) {
        if (!this.seen.has(at)) this.seen.set(at, this.functions.filter((f) => f.body <= at && at < f.end).sort((a, b) => b.body - a.body));
        return this.seen.get(at);
    }

    /** Every const and let: name -> [{ at, fn, block, code, loop, pick }], code its value, pick the part of it that has the name. */
    findDeclarations() {
        const found = new Map();
        for (const m of this.mask.matchAll(/\b(const|let)\s+(?=[\w$[{])/g)) {
            const fn = this.around(m.index)[0] ?? null, block = this.block(m.index);
            for (let at = m.index + m[0].length; ;) {
                const list = '[{'.includes(this.mask[at]), start = at;
                at = list ? this.pair.get(at) + 1 : at + /^[\w$]*/.exec(this.mask.slice(at, at + 200))[0].length;
                const names = list ? this.parts(start + 1, at - 1).map(([a, b]) => this.code.slice(a, b).trim().split(/\s*[:=]\s*/)) : [[this.code.slice(start, at)]];
                at = this.skip(at);
                const loop = this.mask.startsWith('of ', at), given = loop || this.mask[at] === '=';
                const from = this.skip(at + (loop ? 3 : 1)), end = given ? this.end(from, ';,') : at;
                names.forEach((n, i) => {
                    const pick = !list ? null : this.mask[start] === '[' ? i : n[0], name = this.mask[start] === '{' ? n[1] ?? n[0] : n[0];
                    if (!found.has(name)) found.set(name, []);
                    found.get(name).push({ at: m.index, fn, block, loop, pick, code: given && m[1] === 'const' ? [from, end] : null });
                });
                if (this.mask[end] !== ',') break;
                at = this.skip(end + 1);
            }
        }
        return found;
    }
    /** The { of the innermost block around a declaration; a for (const x of y) counts for its body. */
    block(at) {
        for (let i = at - 1; i >= 0; i--) {
            const c = this.mask[i];
            if (')]}'.includes(c)) i = this.pair.get(i) ?? 0;
            else if (c === '(') { const body = this.skip(this.pair.get(i) + 1); return this.mask[body] === '{' ? body : undefined; }
            else if (c === '{') return i;
        }
        return undefined;
    }

    /** The whole expression a string is an operand of: 'a' + b, or the string alone. */
    expression([from, to]) {
        let start = from;
        for (let at = from - 1; at >= 0; at--) {
            const c = this.mask[at];
            if (')]}'.includes(c)) { at = this.pair.get(at) ?? -1; start = at; continue; }
            if ('([{,;?:='.includes(c) || c === '>' && this.mask[at - 1] === '=' || /\breturn$/.test(this.mask.slice(Math.max(0, at - 6), at + 1))) break;
            if (!/\s/.test(c)) start = at;
        }
        return [start, this.end(to, ',;:?')];
    }
}

const NOTHING = Symbol('nothing'), SPREAD = Symbol('one of ...values');

/** Runs the code of an expression again for each way its values can fall. */
class Reader {
    constructor(sources) { this.sources = sources; }

    /**
     * Every text an expression can give. A way that fails cannot happen, or it needs something this reader does not know. Only when none
     * gives a text, more is taken for unknown (guess): 1 what a caller hands over when that fails, 2 what a function gives that fails, 3 all
     * parameters, without asking the callers.
     * The first run takes the first way everywhere, the next ones turn off once, then twice and so on: each way is taken early.
     */
    texts(source, [from, to], guess = 0) {
        const found = new Set(), ways = [[]];
        this.guess = guess;
        let runs = 0;
        for (; runs < ways.length && runs < MOST; runs++) {
            this.taken = ways[runs]; this.asked = []; this.known = new Map(); this.decided = new Map(); this.deep = 0; this.steps = 0; this.failed = 0;
            let value;
            try { value = this.run(source, from, to, WAIT); } catch (error) { if (error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error; value = null; }
            if (typeof value === 'string') found.add(value);
            for (let i = ways[runs].length; i < this.asked.length; i++)
                for (let n = 1; n < this.asked[i][1]; n++) ways.push([...this.asked.slice(0, i).map(([taken]) => taken), n]);
            if (runs === ENOUGH && ![...found].some((text) => STATEMENT.test(text))) break;
        }
        this.cut = runs < ways.length && runs === MOST;
        return found.size > 0 || guess === 3 ? [...found] : this.texts(source, [from, to], guess + 1);
    }
    /** Whether a text is a constant that only ever stands as ${NAME} in other texts: these are the statements. */
    isPart(source, at) {
        const name = /(?:const|,)\s+(\w+)\s*=\s*$/.exec(source.mask.slice(Math.max(0, at - 100), at))?.[1];
        if (name === undefined || source.around(at).length > 0) return false;
        const word = new RegExp(String.raw`(?<![\w$.])${name}(?![\w$])`, 'g'), files = [...this.sources.values()].filter((s) => s === source || s.imports.get(name)?.[0] === source.path);
        // In the code itself it stands at its declaration and in imports only, in a template always alone
        const outside = files.flatMap((s) => [...s.mask.replace(/^import\b[^;]*;/gm, (m) => ' '.repeat(m.length)).matchAll(word)].filter((m) => s !== source || m.index > at));
        const inside = files.flatMap((s) => [...s.code.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]).filter((use) => use.search(word) >= 0));
        return outside.length === 0 && inside.length > 0 && inside.every((use) => use === name);
    }
    /** One of several values: the next run takes the next one. about: what is decided, which falls the same way in the whole run. */
    choose = (values, about) => {
        if (values.length < 2) return values[0];
        const n = this.decided.get(about) ?? this.taken[this.asked.length] ?? 0;
        if (about === undefined || !this.decided.has(about)) this.asked.push([n, values.length]);
        if (about !== undefined) this.decided.set(about, n);
        return values[n];
    };
    /** Ends a run that goes round for ever, on a slow computer at the same place as on a fast one. */
    step = () => { if (++this.steps > STEPS) throw new Error('This run has no end'); };
    unknown = (name) => unknown(name, this.choose, this.step);
    /** A map asked for something unknown gives any of its values, or none. */
    maps = ((reader) => class extends Map {
        get(key) { return nameOf(key) === undefined ? super.get(key) : reader.choose([...this.values(), undefined], `${nameOf(key)} of ${[...this.keys()]}`); }
    })(this);
    /** What askDecisions (sql-branches.mjs) asks: what is not known falls one way in one run and the other way in another. */
    decisions = {
        Map: this.maps,
        Boolean: (value) => (nameOf(value) === undefined && !Number.isNaN(value) ? Boolean(value) : this.choose([true, false], nameOf(value))),
        __if: (value) => (nameOf(value) !== undefined ? this.choose([value, false], nameOf(value)) : Number.isNaN(value) ? this.choose([0, 1]) : value),
        __case: (value, cases) => (isOpen(value) ? this.choose([value, ...cases], `switch ${String(value)}`) : value),
        __in: (key, on) => (isOpen(key) ? this.choose([false, true], `${String(key)} in ${nameOf(on) ?? Object.keys(on)}`) : key in on),
        __of: (value, kind) => (isOpen(value) || nameOf(kind) !== undefined ? this.choose([false, true], `${String(value)} instanceof ${String(kind)}`) : value instanceof kind),
        __nil: (value) => (nameOf(value) === undefined ? value : this.choose([value, undefined], `${nameOf(value)} == null`)),
        __not: (value) => (nameOf(value) === undefined ? !value : !this.choose([true, false], nameOf(value))),
        __type: (value) => (nameOf(value) === undefined ? typeof value : this.unknown(`typeof ${nameOf(value)}`)),
        __cmp: (left, sign, right, sum) => {
            this.step();
            if (Number.isNaN(left) || Number.isNaN(right) || sum !== undefined && (isOpen(left) || isOpen(right))) return this.choose([false, true], sum);
            if (nameOf(left) !== undefined || nameOf(right) !== undefined) {
                const [a, b] = [left, right].map((v) => nameOf(v) ?? String(v)), not = sign.startsWith('!');
                return this.choose([false, true], `${a} ${not ? sign.replace('!', '=') : sign} ${b}`) !== not;
            }
            switch (sign) {
                case '===': return left === right;
                case '!==': return left !== right;
                case '==': return left == right;
                case '!=': return left != right;
                case '<': return left < right;
                case '>': return left > right;
                case '<=': return left <= right;
                default: return left >= right;
            }
        },
    };

    /** The value of the code from..to, its free names looked up where it stands. */
    run(source, from, to, timeout) {
        const scope = new Proxy({}, {
            has: () => true,
            get: (_, name) => { this.step(); return typeof name === 'symbol' ? undefined : this.decisions[name] ?? this.name(source, name, from); },
        });
        const work = source.compiled(from, to);
        reading.by = this;
        if (timeout === undefined) return work(scope);
        // The limit counts for a call only, not for a function that is called later
        globalThis.__sqlText = () => work(scope);
        try { return runInThisContext('__sqlText()', { timeout }); } finally { delete globalThis.__sqlText; }
    }
    /** As run, but what is no expression alone (await x) is unknown. Any other error ends this run: another one has a value there. */
    value(source, from, to, name) {
        if (this.deep >= DEEPEST) return this.unknown(name);
        this.deep++;
        try { return this.run(source, from, to); } catch (error) { if (error?.name === 'SyntaxError') return this.unknown(name); throw error; } finally { this.deep--; }
    }

    name(source, name, at) {
        if (name in GLOBALS) return GLOBALS[name];
        const place = this.find(source, name, at), key = `${source.path}:${name}:${place?.at}`;
        if (this.known.has(key)) return this.known.get(key);
        const value = place === undefined ? this.unknown(name) : this.kind(place.read(), name);
        this.known.set(key, value);
        return value;
    }
    /** A function that gives nothing or an empty map with what is not known gives something unknown, one that fails only when no way gives a text; a fixed object asked with such a key gives each of its values. */
    kind(value, name) {
        if (typeof value === 'function' && !(String(value)).startsWith('⟨')) return (...args) => {
            const guess = args.some((arg) => typeof arg === 'function' || String(arg).includes('⟨'));
            try {
                const result = value(...args);
                return guess && ((result ?? null) === null || result.size === 0) ? this.choose([this.unknown(`${name}()`), result], `${name}(${args.map(String).join()})`) : result;
            } catch (error) {
                if (guess && this.guess >= 2 && ++this.failed < 10) {
                    this.steps = 0;
                    return this.unknown(`${name}()`);
                }
                throw error;
            }
        };
        if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
        return new Proxy(value, { get: (on, key) => (typeof key === 'string' && key.startsWith('⟨') && Object.keys(on).length > 0 ? this.choose([...Object.values(on), undefined], `${key} of ${Object.keys(on)}`) : on[key]) });
    }
    /** Where a name comes from, seen from a place: a const, a loop, a parameter, a function or an import. */
    find(source, name, at) {
        for (const fn of [...source.around(at), null]) {
            const place = this.declared(source, name, at, fn) ?? (fn === null ? undefined : this.parameter(source, name, fn));
            if (place !== undefined) return place;
        }
        const fn = source.functions.find((f) => f.name === name && source.around(f.from).length === 0);
        if (fn !== undefined) {
            const start = source.mask.lastIndexOf('function', fn.from);
            return { at: fn.from, read: () => this.value(source, start, fn.end + 1, name) };
        }
        const [file, there] = source.imports.get(name) ?? [], other = this.sources.get(file);
        return other && { at: -1, read: () => this.name(other, there, other.code.length) };
    }
    declared(source, name, at, fn) {
        const place = (source.declarations.get(name) ?? []).findLast((d) => d.fn === fn && (fn === null || d.at <= at)
            && (d.block === undefined || (d.block < at && at < source.pair.get(d.block))));
        return place && { at: place.at, read: () => {
            if (place.code === null) return this.unknown(name);
            // Names taken from one value belong together: const { where, params } = search(...)
            const key = `${source.path}:${place.code[0]}`;
            if (!this.known.has(key)) this.known.set(key, this.declaration(source, place, name));
            const one = this.known.get(key);
            try { return place.pick === null ? one : typeof place.pick === 'number' ? [...one][place.pick] : one[place.pick]; } catch { return this.unknown(name); }
        } };
    }
    declaration(source, place, name) {
        const value = this.value(source, ...place.code, name);
        // A list made of values nobody knows here stands for any such list
        if (Array.isArray(value) && !place.loop && !place.pick && (value.length === 0 || value.some((v) => typeof v === 'string' && v.includes('⟨') && !WORDS.test(v)))) return this.unknown(name);
        return !place.loop ? value : Array.isArray(value) && value.length > 0 ? this.choose(value) : this.unknown(name);
    }
    parameter(source, name, fn) {
        const n = fn.params.findIndex((p) => p.pattern === name);
        if (n < 0) return fn.params.some((p) => new RegExp(String.raw`\b${name.replace('$', '\\$')}\b`).test(p.pattern)) ? { at: fn.from, read: () => this.unknown(name) } : undefined;
        if (fn.params[n].live) return { at: fn.from, read: () => this.unknown(name) };
        return { at: fn.from, read: () => {
            const { fallback, some } = fn.params[n];
            // Where the type has no null, the caller has looked at it before
            const or = (value) => (value === undefined && fallback !== null ? this.value(source, ...fallback, name) : value === null && some ? this.unknown(name) : value);
            const given = (this.guess === 3 ? [] : this.calls(source, fn.name)).map((c) => [c.args[n] ?? (c.spread ? SPREAD : NOTHING), c.source]);
            if (given.length === 0) return this.choose([this.unknown(name), ...fn.params[n].without, ...(fallback === null ? [] : [or(undefined)])]);
            const [arg, from] = this.choose(given);
            if (arg === NOTHING) return or(undefined);
            if (arg === SPREAD) return this.unknown(name);
            try { return or(this.value(from, ...arg, name)); } catch (error) { if (this.guess === 0) throw error; return this.unknown(name); }
        } };
    }
    /** The calls of a function of a file, there and in the files that import it, one of each text. */
    calls(source, name) {
        if (name === '') return [];
        const key = `${source.path} ${name}`;
        this.called ??= new Map();
        if (!this.called.has(key)) {
            const found = [], word = new RegExp(String.raw`(?<![.\w$]|function\s)${name}\s*\(`, 'g');
            for (const s of this.sources.values()) {
                if (s !== source && !new RegExp(String.raw`import[^;]*\b${name}\b[^;]*from\s*'[^']*/${source.path.split('/').at(-1).replaceAll('.', '\\.')}'`).test(s.code)) continue;
                for (const m of s.code.matchAll(word)) {
                    const open = m.index + m[0].length - 1;
                    if (s.mask[open] !== '(' || s.functions.some((f) => f.from === open + 1)) continue;
                    const args = s.parts(open + 1, s.pair.get(open));
                    const spread = args.findIndex(([a]) => s.code.startsWith('...', a));
                    found.push({ source: s, args: spread < 0 ? args : args.slice(0, spread), spread: spread >= 0 });
                }
            }
            this.called.set(key, found);
        }
        return this.called.get(key);
    }
}

const ESCAPES = { n: '\n', r: '\r', t: '\t', 0: '\0' };
const plain = (text) => text.replace(/\\(\n|[\s\S])/g, (_, c) => (c === '\n' ? '' : ESCAPES[c] ?? c));
/** A string as it is written, its ${ } parts as ⟨code⟩. */
function written(code, [from, to, quote]) {
    if (quote !== '`') return plain(code.slice(from + 1, to - 1));
    let text = '', start = from + 1;
    for (let i = start; i < to - 1; i++) {
        if (code[i] === '\\') { i++; continue; }
        if (code[i] !== '$' || code[i + 1] !== '{') continue;
        let depth = 0, end = i + 1;
        for (let inside = false; end < to; end++) {
            // A template in the part may hold brackets of its own, in pairs
            if (code[end] === '\\') end++;
            else if ('\'"'.includes(code[end]) && !inside) { const q = code[end]; for (end++; code[end] !== q; end++) if (code[end] === '\\') end++; }
            else if (code[end] === '`') inside = !inside;
            else if (code[end] === '{') { depth++; } else if (code[end] === '}' && --depth === 0) break;
        }
        text += `${plain(code.slice(start, i))}⟨${code.slice(i + 2, end).replace(/\s+/g, ' ').replaceAll('⟨', '').trim()}⟩`;
        i = end; start = end + 1;
    }
    return text + plain(code.slice(start, to - 1));
}

/** The files of the server: TypeScript under server/src, without the scripts of the pages (modules/<key>/js). */
export function serverFiles(root) {
    const from = join(root, 'server', 'src');
    if (!existsSync(from)) return [];
    return readdirSync(from, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')).map((e) => join(e.parentPath, e.name))
        .filter((path) => !/\/(js|node_modules)\//.test(relative(from, path))).sort();
}

/** A text without the names of what is not known. */
const bare = (sql) => sql.replace(/⟨[^⟩]*⟩/g, '⟨⟩');
/** What SQLite says against a statement on the tables of schema/sqlite/current.sql; null: it takes it. */
function fault(db, sql) {
    try { db.prepare(sql); return null; } catch (error) { return error.message; }
}

/** The three of the full-text search: an index in SQLite, a table in PostgreSQL. */
const SEARCHED = ['SearchItems', 'SearchCheckouts', 'SearchLog'];
/**
 * Whether a whole statement about one of them is the one for 'sqlite', with rowid or MATCH, or the one for 'postgres', with "Id" (rowIdOf in
 * db/search-names.ts). Each is put together in one place for both; null: any other statement.
 */
export const formOf = (sql) => (!SEARCHED.some((name) => sql.includes(`"${name}"`)) ? null : /\b(?:rowid|MATCH)\b/.test(sql) ? 'sqlite' : 'postgres');

/** Every SQL text under server/src; only: a test of the file name, for the statements of some files. */
export function readSqlTexts(root, only = () => true) {
    const sources = new Map(serverFiles(root).map((path) => [path, new Source(path)]));
    const reader = new Reader(sources);
    const pieces = [], statements = [], cuts = [], [db, tables] = [1, 2].map(() => new DatabaseSync(':memory:'));
    for (const one of [db, tables]) one.exec(readFileSync(join(root, 'schema', 'sqlite', 'current.sql'), 'utf8'));
    for (const name of SEARCHED) {
        const columns = tables.prepare('SELECT name FROM pragma_table_info(?)').all(name).map((c) => `"${c.name}" TEXT`);
        if (columns.length > 0) tables.exec(`DROP TABLE "${name}"; CREATE TABLE "${name}" ("Id" INTEGER PRIMARY KEY, ${columns.join(', ')})`);
    }
    /** Whether a statement can begin with this string: what begins with other words is none, whatever comes then. */
    const begins = (source, [from, to, quote]) => {
        const { code, literals } = source;
        if (quote !== '`') return STATEMENT.test(plain(code.slice(from + 1, to - 1)));
        for (let at = from + 1; ;) {
            const next = code.indexOf('${', at), hole = next < 0 || next > to ? to - 1 : next, text = code.slice(at, hole);
            if (text.trim() !== '') return STATEMENT.test(plain(text));
            if (hole === to - 1) return false;
            at = closing(code, literals, hole + 1) + 1;
            const parts = reader.texts(source, [hole + 2, at - 1]);
            if (parts.some((part) => STATEMENT.test(part))) return true;
            if (!parts.some((part) => part.trim() === '')) return false;
        }
    };
    for (const source of sources.values()) {
        const file = relative(root, source.path).split('\\').join('/');
        if (!only(file)) continue;
        const place = (at) => ({ file, line: source.line(at), at, within: source.around(at).map((f) => f.name).filter((name) => name !== '') });
        for (const span of source.strings) {
            const text = written(source.code, span);
            if (WORDS.test(text)) pieces.push({ ...place(span[0]), text });
        }
        const seen = new Set(), runs = /\b(?:all|get|run|insert|scalar)\s*\(\s*\w*[dD]b\b|\.prepare\s*\(|\b\w*[dD]b\.exec\s*\(/.test(source.mask);
        for (const span of source.outer) {
            // Names alone, as `${columns} ${open}` or COLUMNS + ' ' + open, can have every word in them: looked at where a statement is run
            if (span[2] === '/' || !runs && !/[A-Z]/.test(source.code.slice(span[0], span[1]))) continue;
            const range = source.expression(span), code = source.code.slice(...range), joined = runs && range[0] < span[0] && /^[\w$.]+(\([^()]*\))?\s*\+/.test(code);
            if (seen.has(range[0]) || !(joined || /^`\s*\$\{|^.\s*(SAVEPOINT|RELEASE|ROLLBACK|BEGIN|COMMIT)\b/.test(source.code.slice(...span)) || WORDS.test(code))) continue;
            seen.add(range[0]);
            if (range[0] === span[0] ? !begins(source, span) : source.code.startsWith('html`', range[0])) continue;
            if (reader.isPart(source, range[0])) continue;
            const texts = reader.texts(source, range).filter((sql) => STATEMENT.test(sql)).map((sql) => ({ sql, open: sql.includes('⟨'), fault: sql.includes('⟨') ? null : fault(formOf(sql) === 'postgres' ? tables : db, sql) }));
            if (reader.cut && texts.length > 0) cuts.push(place(range[0]));
            // A statement begins here, but no way gives its text: not left out in silence
            if (texts.length === 0 && range[0] === span[0]) texts.push({ sql: `⟨${written(source.code, span).replace(/[⟨⟩]/g, '')}⟩`, open: true, fault: null });
            // Values that never come together give a text that is none, such as IN (), and the beginning of a statement is none
            // either: what SQLite refuses goes when another text of the same place is left, or when it is part of another statement
            const good = texts.filter((t, i) => (t.open ? texts.findIndex((o) => bare(o.sql) === bare(t.sql)) === i : t.fault === null));
            for (const text of good.length > 0 ? good : texts.filter((t) => t.fault !== 'incomplete input')) statements.push({ ...place(range[0]), ...text });
        }
    }
    const whole = statements.filter((s) => s.fault === null || !statements.some((o) => o !== s && o.file === s.file && o.sql.length > s.sql.length && o.sql.includes(s.sql.trim())));
    return { pieces, statements: whole, cuts, sources };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const { statements, pieces, cuts } = readSqlTexts(new URL('../../', import.meta.url).pathname, (file) => file.includes(process.argv[2] ?? ''));
    for (const s of statements) console.log(`${s.file}:${s.line}${s.open ? ' (open)' : s.fault === null ? '' : ` (${s.fault})`}  ${s.sql.replace(/\s+/g, ' ').trim()}`);
    console.error(`${pieces.length} texts with SQL, ${statements.length} whole statements, ${statements.filter((s) => s.open).length} of them open`);
    if (cuts.length > 0) console.error(`More ways than were tried: ${cuts.map((c) => `${c.file}:${c.line}`).join(', ')}`);
}
