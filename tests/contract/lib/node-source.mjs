// The text of a TypeScript file under server/src, as far as node-module-checks.mjs has to understand it: its calls with
// their arguments, the names it defines, and what the registration of a route reaches in the same file. No parser: the CI
// runs the gate without server/node_modules. Everything works on `code`, the source with comments and the content of
// strings and regular expressions blanked (the ${ } parts of a template literal stay), so that brackets can be counted.
import { blankTsComments } from '../../scripts/stock-writes.mjs';

const CLOSE = { '(': ')', '[': ']', '{': '}' };

/** { text: the source without comments, code: also without the content of strings }, every offset as in the source. */
export function readCode(source) {
    const spans = [];
    const text = blankTsComments(source, spans);
    const out = [...text.split('')];
    const blank = i => { if (out[i] !== '\n') out[i] = ' '; };
    for (const [start, end, quote] of spans) {
        if (quote !== '`') { for (let i = start + 1; i < end - 1; i++) blank(i); continue; }
        // A template inside this one is blanked already: its ${ } parts are balanced
        for (let i = start + 1, depth = 0; i < end - 1; i++) {
            if (depth > 0) depth += out[i] === '{' ? 1 : out[i] === '}' ? -1 : 0;
            else if (out[i] === '\\') { blank(i); blank(++i); } else if (out[i] === '$' && out[i + 1] === '{') { depth = 1; i++; } else blank(i);
        }
    }
    return { text, code: out.join('') };
}

/** The index after the bracket that closes the one at `at`; the end of the text when there is none. */
export function closing(code, at) {
    const open = [];
    for (let i = at; i < code.length; i++) {
        if (CLOSE[code[i]]) open.push(CLOSE[code[i]]);
        else if (code[i] === open.at(-1)) { open.pop(); if (open.length === 0) return i + 1; }
    }
    return code.length;
}

/** The parts between commas of what the bracket at `at` holds: [[start, end]], without the blanks around them. */
export function parts(code, at) {
    const end = closing(code, at) - 1, found = [];
    let start = at + 1;
    for (let i = start; i <= end; i++) {
        if (CLOSE[code[i]]) { i = closing(code, i) - 1; continue; }
        if (code[i] !== ',' && i !== end) continue;
        let [from, to] = [start, i];
        while (from < to && /\s/.test(code[from])) from++;
        while (to > from && /\s/.test(code[to - 1])) to--;
        if (to > from) found.push([from, to]);
        start = i + 1;
    }
    return found;
}

/** The calls of a function by one of these names (not its definition): [{ name, at, args, end }]. */
export function callsOf(code, names) {
    const call = new RegExp(String.raw`(?<!\bfunction\s+)(?<![\w$])(${names.join('|')})\s*(?:<[^()]*?>)?\s*\(`, 'g');
    return [...code.matchAll(call)].map(m => {
        const open = m.index + m[0].length - 1;
        return { name: m[1], at: m.index, args: parts(code, open), end: closing(code, open) };
    });
}

// Where the definition that starts at `at` ends: at its ; or, for a function or class, after the line that closes its body
function endOf(code, at) {
    for (let i = at; i < code.length; i++) {
        if (CLOSE[code[i]]) i = closing(code, i) - 1;
        else if (code[i] === ';') return i + 1;
        else if (code[i] === '\n' && code.slice(at, i).trimEnd().endsWith('}')) return i;
        else if (')]}'.includes(code[i])) return i;
    }
    return code.length;
}

/** The names a file defines: [{ name, at, end, scope: [start, end] }], scope the innermost { } around the definition. */
export function definitions(code) {
    const blocks = [...code.matchAll(/\{/g)].map(m => [m.index, closing(code, m.index)]);
    const found = [];
    for (const m of code.matchAll(/\b(?:(?:const|let|var)\s+(?:(\w+)|\{([^{}]*)\}|\[([^[\]]*)\])|(?:function\*?|class)\s+(\w+))/g)) {
        const names = m[1] ?? m[4] ?? (m[2] ?? m[3]).split(',').map(p => p.split('=')[0].split(':').at(-1).replace('...', '').trim()).join(' ');
        const scope = blocks.filter(([from, to]) => from < m.index && m.index < to).at(-1) ?? [0, code.length];
        for (const name of names.split(' ').filter(Boolean)) found.push({ name, at: m.index, end: endOf(code, m.index + m[0].length), scope });
    }
    return found;
}

/** What the code from `at` to `end` reaches: that span and the ones of the names of this file it uses, and so on. */
export function reach(code, defined, at, end) {
    const spans = [[at, end]];
    for (let i = 0; i < spans.length; i++) {
        const [from, to] = spans[i];
        // A name, also after ... but not a member after a dot
        for (const m of code.slice(from, to).matchAll(/(?<![\w$]|(?<!\.\.)\.)[A-Za-z_$][\w$]*/g)) {
            const use = from + m.index;
            const def = defined.filter(d => d.name === m[0] && d.scope[0] <= use && use < d.scope[1]).sort((a, b) => b.scope[0] - a.scope[0])[0];
            if (def && !spans.some(([s, e]) => s <= def.at && def.end <= e)) spans.push([def.at, def.end]);
        }
    }
    return spans;
}

/** Whether the path of a registration, a :param or ${part} for any segment, is the one of a route of routes.json. */
function samePath(path, pattern) {
    const [a, b] = [path.split('/'), pattern.split('/')];
    return a.length === b.length && b.every((want, i) => /^\$\{\w+\}$/.test(a[i])
        || (want.startsWith('{**') ? a[i] === '*' : want.startsWith('{') ? a[i].startsWith(':') : a[i] === want));
}

/**
 * Where the file registers a route: [[start, end]] of the calls. As registeredIn of server/src/routes/contract-list.ts: the path
 * itself, a constant of the file or a template literal in app.get(...), else the path handed to a helper.
 */
export function registrations({ text, code }, { method, path }) {
    const pathOf = ([from, to]) => {
        const arg = text.slice(from, to);
        const value = /^\w+$/.test(arg) ? text.match(new RegExp(String.raw`\bconst ${arg} = (['"\x60][^'"\x60]*['"\x60])`))?.[1] : arg;
        return value?.match(/^(['"`])(\/[^'"`]*)\1$/)?.[2];
    };
    const calls = callsOf(code, [String.raw`[A-Za-z_$][\w$]*`]).filter(c => c.args.length > 1 && samePath(pathOf(c.args[0]) ?? '', path));
    const isMember = c => code[c.at - 1] === '.';
    const direct = calls.filter(c => isMember(c) && c.name === method.toLowerCase());
    return (direct.length > 0 ? direct : calls.filter(c => !isMember(c) && c.name !== 'fetch')).map(c => [c.at, c.end]);
}
