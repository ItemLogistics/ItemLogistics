// sql-branches.mjs: rewrites a piece of the server's code for sql-texts.mjs, so that a decision about a value only a running server knows can
// be taken both ways. a ? b : c, if (a), a && b, a || b, a ?? b, !a, a === b (also !==, <, >, <=, >=), a in b, a instanceof b and switch (a) ask __if,
// __nil, __not, __cmp, __in, __of and __case, which the reader provides, for what they decide on. The methods in ASKED get __ in front of their name, as
// what a list, a set or a pattern says about an unknown value is such a decision too. The heads of for and while stay as they are: a loop
// that has no end would come of it.
const PUNCTUATION = /\.\.\.|=>|[=!]==?|(?:&&|\|\||\?\?|\*\*|>>>?|<<)=?|\?\.(?!\d)|\+\+|--|[-+*/%&|^<>]=|[^\s\w$]/y;
const WORD = /[\w$]+/y;
/** After these a new expression begins. */
const BETWEEN = new Set([';', ',', ':', '?', '=>', '...', 'return', 'throw', 'case', 'else', 'do', 'try', 'finally', 'yield', 'const', 'let', 'default', 'export']);
const ASSIGNS = /^(?:=|\+=|-=|[*/%&|^]=|\*\*=|<<=|>>>?=|&&=|\|\|=|\?\?=)$/;
const COMPARES = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=']);
const HEADS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
/** Methods that say something about their argument. */
const ASKED = ['has', 'hasOwn', 'includes', 'startsWith', 'endsWith', 'test', 'exec', 'indexOf', 'isArray', 'isFinite', 'isInteger', 'isNaN', 'isSafeInteger'];
const JOINS = /^(?:[-+*/%&|^]|\*\*|<<|>>>?|instanceof|in)$/;

/** The bracket that closes the one at i. literals: the strings and regular expressions of the code, start -> end. */
export function closing(code, literals, i) {
    for (let depth = 0; i < code.length; i++) {
        if (literals.has(i)) i = literals.get(i) - 1;
        else if ('([{'.includes(code[i])) depth++;
        else if (')]}'.includes(code[i]) && --depth === 0) return i;
    }
    throw new SyntaxError('A bracket is not closed');
}

/** The code from..to with its decisions asked for. */
export function askDecisions(code, from, to, literals) {
    const text = (tokens) => tokens.map((t) => t.space + t.text).join('');
    /** Around the tokens, the space in front of them left outside. */
    const call = (name, tokens, more = '') => ({ kind: 'done', space: tokens[0].space, text: `${name}(${tokens[0].text}${text(tokens.slice(1))}${more})` });

    function template(start, end) {
        let out = '', at = start;
        for (let i = start; i < end; i++) {
            if (code[i] === '\\') { i++; continue; }
            if (code[i] !== '$' || code[i + 1] !== '{') continue;
            const close = closing(code, literals, i + 1);
            out += code.slice(at, i + 2) + walk(i + 2, close);
            at = i = close;
        }
        return out + code.slice(at, end);
    }

    function read(start, end) {
        const tokens = [];
        for (let i = start; i < end;) {
            const space = /\s*/y; space.lastIndex = i;
            const gap = space.exec(code)[0]; i += gap.length;
            if (i >= end) { tokens.push({ kind: 'end', space: gap, text: '' }); break; }
            const last = tokens.at(-1);
            let kind, value;
            if (literals.has(i)) { const e = literals.get(i); kind = 'value'; value = code[i] === '`' ? template(i, e) : code.slice(i, e); i = e; }
            else if ('([{'.includes(code[i])) {
                const close = closing(code, literals, i), before = last?.text === 'await' ? tokens.at(-2) : last, head = before?.kind === 'word' && code[i] === '(' && HEADS.has(before.text) ? before.text : null;
                const inner = head === 'for' || head === 'while' ? code.slice(i + 1, close) : walk(i + 1, close);
                kind = head === null ? (code[i] === '{' ? 'block' : 'value') : 'head';
                const cases = head !== 'switch' ? [] : [...code.slice(close, closing(code, literals, code.indexOf('{', close))).matchAll(/\bcase\s+('[^']*'|\d+)\s*:/g)].map((m) => m[1]);
                value = code[i] + (head === 'if' ? `__if(${inner})` : cases.length > 0 ? `__case(${inner}, [${cases}])` : inner) + code[close];
                i = close + 1;
            } else {
                const at = /[\w$]/.test(code[i]) ? WORD : PUNCTUATION;
                at.lastIndex = i;
                value = at.exec(code)[0]; kind = at === WORD ? 'word' : 'sign'; i += value.length;
            }
            if (kind === 'word' && ASKED.includes(value) && /^\??\.$/.test(last?.text ?? '') && code[i] === '(') value = `__${value}`;
            tokens.push({ kind, space: gap, text: value });
        }
        return tokens;
    }

    /** Parts between the signs that wanted accepts, and these signs. */
    const split = (tokens, wanted) => {
        const parts = [[]], signs = [];
        for (const t of tokens) if (t.kind === 'sign' && wanted(t.text)) { signs.push(t); parts.push([]); } else parts.at(-1).push(t);
        return parts.some((p) => p.length === 0) ? null : { parts, signs };
    };
    function comparison(tokens) {
        const found = split(tokens, (sign) => COMPARES.has(sign));
        if (found?.signs.length === 1) {
            const [left, right] = found.parts.map((side) => (side[0].text === 'typeof' ? [call('__type', side.slice(1))] : side));
            // A sum of something unknown is no value with a name: then the code itself says what is decided
            const sum = [...left, ...right].some((t, i) => i > 0 && t.kind === 'sign' && JOINS.test(t.text)) ? `, ${JSON.stringify(text(tokens).trim())}` : '';
            return [{ kind: 'done', space: left[0].space, text: `__cmp(${text(left).trimStart()}, '${found.signs[0].text}', ${text(right)}${sum})` }];
        }
        const at = tokens.findIndex((t, i) => i > 0 && i < tokens.length - 1 && t.kind === 'word' && (t.text === 'in' || t.text === 'instanceof') && !/^\??\.$/.test(tokens[i - 1].text));
        if (at > 0) return [{ kind: 'done', space: tokens[0].space, text: `${tokens[at].text === 'in' ? '__in' : '__of'}(${text(tokens.slice(0, at)).trimStart()}, ${text(tokens.slice(at + 1))})` }];
        const [first, ...rest] = tokens;
        return first?.text === '!' && rest.length > 0 && !rest.some((t, i) => JOINS.test(t.text) || COMPARES.has(t.text) || i > 0 && t.text === '!') ? [{ ...call('__not', comparison(rest)), space: first.space }] : tokens;
    }
    function expression(tokens) {
        const either = split(tokens, (sign) => sign === '||' || sign === '??');
        if (either === null) return tokens;
        return either.parts.flatMap((part, i) => {
            const both = split(part, (sign) => sign === '&&');
            const joined = both === null ? part : both.parts.flatMap((p, k) => (k < both.signs.length ? [call('__if', comparison(p)), both.signs[k]] : comparison(p)));
            return i < either.signs.length ? [call(either.signs[i].text === '??' ? '__nil' : '__if', joined), either.signs[i]] : joined;
        });
    }

    function walk(start, end) {
        const tokens = read(start, end), out = [];
        let part = [];
        const close = (sign) => {
            if (part.length > 0) { const done = expression(part); out.push(...(sign === '?' ? [call('__if', done)] : done)); }
            part = [];
        };
        tokens.forEach((t, i) => {
            const property = tokens[i - 1]?.text === '.' || tokens[i - 1]?.text === '?.';
            if (t.kind === 'end' || t.kind === 'head' || (t.kind !== 'value' && !property && (BETWEEN.has(t.text) || ASSIGNS.test(t.text) || (t.text === '*' && tokens[i - 1]?.text === 'yield')))) { close(t.text); out.push(t); return; }
            part.push(t);
            // A block ends here, but an object that is used goes on
            if (t.kind === 'block' && !tokens[i + 1]?.text.startsWith('[') && !(tokens[i + 1]?.kind === 'sign' && !BETWEEN.has(tokens[i + 1].text) && tokens[i + 1].text !== '!')) close('');
        });
        close('');
        return text(out);
    }
    return walk(from, to);
}

// ---- What is not known ----

const NAMES = new WeakMap();
/** The name of a value nobody knows here, also of a text that is nothing but one; undefined: it is known. */
export const nameOf = (value) => (typeof value === 'function' ? NAMES.get(value) : typeof value === 'string' ? /^⟨([^⟩]*)⟩$/.exec(value)?.[1] : undefined);
/**
 * A value only a running server knows: every use of it is unknown too, and as a text it is ⟨name⟩. choose(values, about): see Reader.
 * row: it is one of a list, so it can itself be a short list, such as a key with its value.
 */
export function unknown(name, choose, step, row = false) {
    const shown = `⟨${name}⟩`, other = (more, isRow) => unknown(more, choose, step, isRow);
    const value = new Proxy(function () {}, {
        has: (_, key) => choose([false, true], `${String(key)} in ${name}`),
        get: (_, key) => {
            step();
            if (key === Symbol.toPrimitive) return () => shown;
            if (key === 'toString' || key === 'valueOf' || key === 'join') return () => shown;
            if (key === 'length') return choose([1, 0], `${name}.length`);
            if (key === 'map' || key === 'flatMap') return (make) => [make(other(name, true), 0)];
            if (key === Symbol.iterator) return function* () { for (let i = 0; i < (row ? 4 : 1); i++) yield other(name, true); };
            return typeof key === 'symbol' ? undefined : other(`${name}.${key.replace(/^__/, '')}`);
        },
        apply: () => { step(); return other(`${name}()`); },
        construct: () => other(name),
    });
    NAMES.set(value, name);
    return value;
}

/** The reader whose code runs just now. */
export const reading = { by: null };
/** Whether something in this value is not known; NaN is a sum with something unknown in it. */
export const isOpen = (value) => nameOf(value) !== undefined || Number.isNaN(value) || typeof value === 'string' && value.includes('⟨');
// __has(x) and the like, which askDecisions writes for has(x): what is not known falls both ways. On every object, as a set, a list, a text and a pattern have them
for (const name of ASKED) Object.defineProperty(Object.prototype, `__${name}`, { value: function (...args) {
    const plain = this[name](...args);
    // What a list or a set holds for certain it has, whatever else is in it
    if (!args.some(isOpen) && !(typeof this === 'string' ? isOpen(this) : !plain && (Array.isArray(this) || this instanceof Set) && [...this].some(isOpen))) return plain;
    const about = `${name}(${args.map(String)}) of ${this instanceof RegExp ? this : typeof this === 'object' ? [...this[Symbol.iterator] ? this : Object.keys(this)] : this}`;
    // What the name of the value itself gives comes first: the other way is one that turns off
    return reading.by.choose(name === 'indexOf' ? [plain, plain < 0 ? 0 : -1] : name === 'exec' ? [plain, plain === null ? reading.by.unknown(about) : null] : [plain, !plain], about);
} });
