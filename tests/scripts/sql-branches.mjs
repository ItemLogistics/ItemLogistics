// sql-branches.mjs: rewrites a piece of the server's code for sql-texts.mjs, so that a decision about a value only a running server knows can
// be taken both ways. a ? b : c, if (a), a && b, a || b, a ?? b, !a and a === b (also !==, <, >, <=, >=) ask __if, __nil, __not and __cmp, which
// sql-texts.mjs provides, for what they decide on. The heads of for and while stay as they are: a loop that has no end would come of it.
const PUNCTUATION = /\.\.\.|=>|[=!]==?|(?:&&|\|\||\?\?|\*\*|>>>?|<<)=?|\?\.(?!\d)|\+\+|--|[-+*/%&|^<>]=|[^\s\w$]/y;
const WORD = /[\w$]+/y;
/** After these a new expression begins. */
const BETWEEN = new Set([';', ',', ':', '?', '=>', '...', 'return', 'throw', 'case', 'else', 'do', 'try', 'finally', 'yield', 'const', 'let', 'default', 'export']);
const ASSIGNS = /^(?:=|\+=|-=|[*/%&|^]=|\*\*=|<<=|>>>?=|&&=|\|\|=|\?\?=)$/;
const COMPARES = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=']);
const HEADS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);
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
                value = code[i] + (head === 'if' ? `__if(${inner})` : inner) + code[close];
                i = close + 1;
            } else {
                const at = /[\w$]/.test(code[i]) ? WORD : PUNCTUATION;
                at.lastIndex = i;
                value = at.exec(code)[0]; kind = at === WORD ? 'word' : 'sign'; i += value.length;
            }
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
            return [{ kind: 'done', space: left[0].space, text: `__cmp(${text(left).trimStart()}, '${found.signs[0].text}', ${text(right)})` }];
        }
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
