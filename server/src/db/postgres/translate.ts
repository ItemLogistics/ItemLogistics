// The SQL of the app as PostgreSQL reads it (#50). Every statement is written once, for both databases (docs/development.md); what is
// left between them is put right here. Nothing is read but the text. What PostgreSQL has no word for is refused with the text in the
// message, and so is what it is known to read in another way. The place of NULL in an order and rows without an order are not looked at
// here: docs/development.md has the rules for them.
//
// - A parameter (?, ?1, :name) becomes $1; one that is there twice keeps its number.
// - A name in capitals and small letters, or one of a table or column, gets quotes, as PostgreSQL reads Users as users.
// - Text is compared and sorted by bytes, as SQLite does. The columns are made with COLLATE "C"; a parameter, a constant and a
//   number written as text have the order of the database instead, which may be German: lower('Ä') would be 'ä' then. So these get
//   COLLATE "C", and stay as they are only beside a column, whose order wins (settled).
// - A parameter has its type from what it stands beside. Where nothing gives it one, PostgreSQL takes it as text, also a number: that
//   is refused, and CAST(? AS TEXT) or CAST(? AS BIGINT) says what it is.
// - Every number is a whole one. sum() is made one again, as PostgreSQL gives another kind, which divides with a fraction.
// - x COLLATE NOCASE becomes lower(x), on both sides of a comparison: the index is on lower(x). In a CASE it is refused, as SQLite takes
//   it for the value of the CASE, too.
// - json_each(?), a list bound as one JSON text, gives its values as text.
// - LIKE has no sign that takes the meaning from % and _ unless ESCAPE names one, as in SQLite.
// - What is only there for SQLite's speed goes: INDEXED BY, NOT INDEXED, CROSS JOIN with a condition.

export interface Translated {
    readonly text: string;
    /** What $1, $2 and so on stand for: a place among the values without a name, from 0 on, or a name (bindValues). */
    readonly params: readonly (number | string)[];
    /** Which of them are lists for json_each. */
    readonly lists: ReadonlySet<number>;
}

type Kind = 'space' | 'comment' | 'text' | 'quoted' | 'param' | 'number' | 'word' | 'sign';
/** A piece of the text. up: a word that is no name, in capitals, or the sign; out: what is written for it. */
interface Token { readonly kind: Kind; readonly text: string; readonly up: string; out: string }

const PIECES = /(\s+)|(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*')|("(?:[^"]|"")*")|(\?\d*|:\w+)|(\d+(?:\.\d+)?(?![\w.]))|([A-Za-z_]\w*)|((?!->|==|<<|>>)(?:\|\||<>|!=|<=|>=|[-+*/%=<>(),.;]))/y;
const KINDS: readonly Kind[] = ['space', 'comment', 'text', 'quoted', 'param', 'number', 'word', 'sign'];

/** Words both databases understand in the same way. One in capitals that is not here is refused. */
const KEYWORDS = new Set(`ALL AND AS ASC BEGIN BETWEEN BIGINT BY CASE CAST COLLATE COMMIT CONFLICT CROSS CURRENT DELETE DESC DISTINCT DO ELSE END ESCAPE
    EXCEPT EXISTS FILTER FIRST FOLLOWING FROM GROUP HAVING IN INNER INSERT INTEGER INTERSECT INTO IS JOIN LAST LEFT LIKE LIMIT MATERIALIZED NOT
    NOTHING NULL NULLS OFFSET ON OR ORDER OUTER OVER PARTITION PRECEDING RECURSIVE RELEASE RETURNING ROLLBACK ROWS SAVEPOINT SELECT SET TEXT THEN TO
    UNBOUNDED UNION UPDATE VALUES WHEN WHERE WITH`.split(/\s+/));
/** Functions both have, with the same result for text and whole numbers. */
const FUNCTIONS = new Set(['abs', 'coalesce', 'count', 'length', 'lower', 'max', 'min', 'nullif', 'octet_length', 'replace', 'row_number', 'substr', 'sum', 'trim', 'upper']);
/** Those that give text made from text, and those that give a number whatever they get. */
const OF_TEXT = new Set(['LOWER', 'UPPER', 'REPLACE', 'SUBSTR', 'TRIM']);
const OF_NUMBER = new Set(['COUNT', 'INSTR', 'LENGTH', 'OCTET_LENGTH', 'ROW_NUMBER', 'SUM']);
/** Words that are values of PostgreSQL's own, such as the account or the day where the server stands. */
const OWN_VALUES = /^(user|(current|session|system)_user|current_(role|catalog|schema|date|time|timestamp)|localtime|localtimestamp)$/i;
/** Names SQLite knows by itself. */
const OWN_NAMES = /^(rowid|_rowid_|oid|main|temp|sqlite_\w+|pragma_\w+)$/i;
const COMPARES = new Set(['=', '<>', '!=', '<', '>', '<=', '>=']);
const RECKONS = new Set(['+', '-', '*', '/', '%']);
/** What stands before or behind a whole value. */
const EDGES = new Set(`( ) , ; ALL AND AS ASC BY CASE CROSS DESC DISTINCT ELSE END EXCEPT FROM GROUP HAVING INNER INTERSECT JOIN LEFT LIMIT NOT NULLS OFFSET ON OR
    ORDER RETURNING ROWS SELECT SET THEN UNION VALUES WHEN WHERE`.split(/\s+/));

const known = new WeakMap<ReadonlySet<string>, Map<string, Translated>>();

/** The statement as PostgreSQL reads it. names: every table and column, as they are written in the tables. Each text is read once. */
export function translate(sql: string, names: ReadonlySet<string>): Translated {
    let texts = known.get(names);
    if (texts === undefined) known.set(names, texts = new Map());
    let found = texts.get(sql);
    if (found === undefined) {
        // Texts with a list of ? in them are as many as there are lengths of lists
        if (texts.size >= 5_000) texts.clear();
        texts.set(sql, found = new Statement(sql, names).translated());
    }
    return found;
}

/**
 * The values for $1, $2 and so on, from what the caller of all(), get() or run() gave: values in their order, before them perhaps
 * one object with those that have a name. One too many or too few is an error.
 */
export function bindValues<T>({ params, lists }: Translated, given: readonly (T | Readonly<Record<string, T>>)[]): T[] {
    const [first] = given;
    const named = typeof first === 'object' && first !== null && !ArrayBuffer.isView(first) ? first as Readonly<Record<string, T>> : undefined;
    const rest = (named === undefined ? given : given.slice(1)) as readonly T[];
    for (const name of Object.keys(named ?? {})) if (!params.includes(name)) throw new Error(`No parameter :${name} in the statement`);
    const most = Math.max(0, ...params.map((p) => (typeof p === 'number' ? p + 1 : 0)));
    if (rest.length !== most) throw new Error(`${rest.length} values for a statement with ${most}`);
    return params.map((param, i) => {
        const value = typeof param === 'number' ? rest[param] : named?.[param];
        if (value === undefined) throw new Error(`No value for ${typeof param === 'number' ? `parameter ${param + 1}` : `:${param}`}`);
        return lists.has(i + 1) && typeof value === 'string' && value.includes('\\u') ? storable(value) as T : value;
    });
}

/** A list in JSON without what PostgreSQL cannot have in a text: the character 0 and half of a pair become U+FFFD, as in every other value. */
const storable = (json: string): string =>
    JSON.stringify(JSON.parse(json, (_, value: unknown) => (typeof value === 'string' ? value.replaceAll('\0', '\uFFFD').toWellFormed() : value)));

class Statement {
    private readonly sql: string;
    private readonly names: ReadonlySet<string>;
    private readonly tokens: Token[] = [];
    /** Those that count: without spaces and comments. */
    private readonly parts: Token[];
    /** The bracket that belongs to each one, and the END of each CASE. */
    private readonly pair = new Map<number, number>();
    private readonly lists = new Set<number>();
    private readonly lowered = new Set<number>();
    private readonly gone = new Set<number>();
    /** Parameters and constants that have COLLATE "C". */
    private readonly texts = new Set<number>();
    /** Each AND that belongs to a BETWEEN. */
    private readonly bounds = new Set<number>();

    constructor(sql: string, names: ReadonlySet<string>) {
        this.sql = sql;
        this.names = names;
        PIECES.lastIndex = 0;
        while (PIECES.lastIndex < sql.length) {
            const at = PIECES.lastIndex, match = PIECES.exec(sql);
            if (match === null) this.refuse(sql.slice(at, at + 20));
            const text = match[0], kind = KINDS[match.findIndex((group, i) => i > 0 && group !== undefined) - 1]!;
            this.tokens.push({ kind, text, up: kind === 'sign' || kind === 'word' && !this.isName(text) ? text.toUpperCase() : '', out: text });
        }
        this.parts = this.tokens.filter((t) => t.kind !== 'space' && t.kind !== 'comment');
        const open: number[] = [];
        this.parts.forEach((t, i) => {
            const isCase = this.up(i - 1) !== '.' && (t.up === 'CASE' || t.up === 'END');
            if (t.text === '(' || isCase && t.up === 'CASE') open.push(i);
            if (t.text !== ')' && !(isCase && t.up === 'END')) return;
            const from = open.pop() ?? this.refuse(t.text);
            if (this.up(from) !== (isCase ? 'CASE' : '(')) this.refuse(t.text);
            this.pair.set(from, i).set(i, from);
        });
        if (open.length > 0) this.refuse(this.parts[open[0]!]!.text);
        this.parts.forEach((t, i) => { if (t.up === 'BETWEEN') this.bounds.add(this.level(i + 1, this.parts.length - 1).find((at) => this.up(at) === 'AND') ?? this.refuse('BETWEEN')); });
    }

    translated(): Translated {
        const params = this.numbers();
        this.parts.forEach((_, i) => this.word(i));
        // From the inside of a statement outwards: what is written around a part must stand around what the part became
        this.parts.forEach((_, i) => this.cast(i));
        this.parts.forEach((_, i) => this.value(i));
        this.parts.forEach((_, i) => { this.like(i); this.noCase(i); });
        for (const and of this.bounds) this.lowerBound(and);
        return { text: this.tokens.map((t) => t.out).join(''), params, lists: this.lists };
    }

    private refuse(what: string): never {
        throw new Error(`Not for PostgreSQL: ${what.trim()}, in: ${this.sql.trim()}`);
    }
    private isName(word: string): boolean { return this.names.has(word) || /[a-z]/.test(word) && /[A-Z]/.test(word); }
    private up(i: number): string { return this.parts[i]?.up ?? ''; }
    private kind(i: number): Kind | undefined { return this.parts[i]?.kind; }
    private close(i: number): number { return this.pair.get(i)!; }
    private drop(from: number, to: number): void { for (let i = from; i <= to; i++) { this.parts[i]!.out = ''; this.gone.add(i); } }
    private wrap(from: number, before: string, to: number, after: string): void {
        this.parts[from]!.out = before + this.parts[from]!.out;
        this.parts[to]!.out += after;
    }

    /** Gives each parameter its $n, and says what it stands for: as SQLite counts them, ? is one more than the highest before it. */
    private numbers(): (number | string)[] {
        const places = new Map<string, number>(), named: number[] = [], dollars = new Map<number, number>();
        let highest = 0;
        for (const t of this.parts.filter((p) => p.kind === 'param')) {
            const isName = t.text.startsWith(':');
            const place = isName ? places.get(t.text) ?? highest + 1 : t.text === '?' ? highest + 1 : Number(t.text.slice(1));
            if (place === 0) this.refuse(t.text);
            if (isName && !places.has(t.text)) { places.set(t.text, place); named.push(place); }
            highest = Math.max(highest, place);
            if (!dollars.has(place)) dollars.set(place, dollars.size + 1);
            t.out = `$${dollars.get(place)}`;
        }
        const nameOf = new Map([...places].map(([name, place]) => [place, name.slice(1)]));
        // node:sqlite hands the values without a name to the places without a name
        return [...dollars.keys()].map((place) => nameOf.get(place) ?? place - 1 - named.filter((n) => n < place).length);
    }

    /** Names, functions, and the words that go or change alone. */
    private word(i: number): void {
        const t = this.parts[i]!, next = this.up(i + 1), before = this.up(i - 1);
        if (t.kind === 'sign') {
            if (t.text === ';' && i < this.parts.length - 1) this.refuse('several statements');
            // || binds more than + in SQLite and less in PostgreSQL
            if (t.text === '||' && [this.up(this.start(i - 1) - 1), next, this.up(this.end(i + 1) + 1)].some((sign) => RECKONS.has(sign))) this.refuse('|| beside + - * / %: put it in brackets');
            return;
        }
        if (t.kind === 'number' && (before === '.' || t.text.includes('.'))) this.refuse(`${before === '.' ? '.' : ''}${t.text}, not a whole number`);
        if (t.kind !== 'word' || this.gone.has(i)) return;
        const ofTable = before === '.' || next === '.';
        if (OWN_NAMES.test(t.text) && !this.names.has(t.text)) this.refuse(t.text);
        if (this.isName(t.text)) { t.out = `"${t.text}"`; return; }
        if (OWN_VALUES.test(t.text)) this.refuse(t.text);
        if (ofTable) return;
        if (next === '(' && !KEYWORDS.has(t.up)) { this.call(i); return; }
        if (this.kind(i + 1) === 'text' && t.text.length === 1) this.refuse(`${t.text}'...'`);
        if (t.up === 'INDEXED') {
            if (before === 'NOT') this.drop(i - 1, i); else if (next === 'BY') this.drop(i, i + 2); else this.refuse('INDEXED');
            return;
        }
        if (t.up === 'NOCASE' && before === 'COLLATE' || t.text === 'excluded') return;
        if (t.text === t.up && !KEYWORDS.has(t.up)) this.refuse(t.text);
        if (t.up === 'OR' && (before === 'INSERT' || before === 'UPDATE')) this.refuse(`${before} OR ${next}`);
        if (t.up === 'IS' && !['NULL', 'DISTINCT'].includes(next === 'NOT' ? this.up(i + 2) : next)) this.refuse('IS between two values');
        if (t.up === 'COLLATE' && next !== 'NOCASE') this.refuse(`COLLATE ${this.parts[i + 1]?.text ?? ''}`);
        if (t.up === 'CROSS' && next === 'JOIN' && this.hasCondition(i + 2)) t.out = 'INNER';
        if (t.up === 'LIMIT' && next === '-') {
            if (this.parts[i + 2]?.text !== '1') this.refuse('LIMIT with a number below 0');
            this.drop(i + 1, i + 2);
            t.out = 'LIMIT ALL';
        }
    }

    /** Whether the table that is joined at i has an ON. */
    private hasCondition(i: number): boolean {
        for (; i < this.parts.length; i++) {
            const word = this.up(i);
            if (word === 'ON') return true;
            if (word === '(') i = this.close(i);
            else if ([')', ',', 'JOIN', 'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'UNION'].includes(word)) return false;
        }
        return false;
    }

    /** A function: the name at i, its bracket behind it. */
    private call(i: number): void {
        const t = this.parts[i]!, name = t.text.toLowerCase(), end = this.close(i + 1);
        if (name === 'instr') { t.out = 'strpos'; return; }
        if (name === 'json_each') {
            if (end !== i + 3 || this.kind(i + 2) !== 'param') this.refuse('json_each of anything but a parameter');
            const param = this.parts[i + 2]!.out;
            this.lists.add(Number(param.slice(1)));
            // An alias of its own, or this one: before PostgreSQL 16 a query in FROM needs a name
            const has = this.up(end + 1) === 'AS' || this.kind(end + 1) === 'quoted';
            this.drop(i, end);
            t.out = `(SELECT "e"."value" COLLATE "C" AS "value" FROM json_array_elements_text(CAST(${param} AS json)) AS "e" ("value"))${has ? '' : ' AS "json_each"'}`;
            return;
        }
        if (!FUNCTIONS.has(name)) this.refuse(`${t.text}()`);
        if ((name === 'max' || name === 'min') && this.args(i + 1).length > 1) this.refuse(`${t.text}() of several values`);
        // From a place below 1 SQLite counts from the end; only a number shows that it is not
        if (name === 'substr') { const [from, to] = this.args(i + 1)[1] ?? [0, 0]; if (from !== to || !/^[1-9]/.test(this.parts[from]!.text)) this.refuse('substr() from anywhere but a fixed place'); }
    }

    /** What is between the bracket at i and its end, cut at the commas: [from, to] each. */
    private args(i: number): [number, number][] {
        const found: [number, number][] = [], end = this.close(i);
        for (let from = i + 1, at = from; at <= end; at++) {
            if (this.up(at) === '(') at = this.close(at);
            else if (at === end || this.up(at) === ',') { if (at > from) found.push([from, at - 1]); from = at + 1; }
        }
        return found;
    }

    private cast(i: number): void {
        if (this.kind(i) === 'word' && this.up(i) === 'SUM' && this.up(i + 1) === '(') this.wrap(i, 'CAST(', this.overEnd(this.close(i + 1)), ' AS BIGINT)');
        if (this.up(i) !== 'CAST' || this.up(i + 1) !== '(') return;
        const end = this.close(i + 1), type = this.up(end - 1);
        if (this.up(end - 2) !== 'AS' || !['INTEGER', 'BIGINT', 'TEXT'].includes(type)) this.refuse(`CAST AS ${type}`);
        // INTEGER has 32 bits in PostgreSQL
        if (type === 'INTEGER') this.parts[end - 1]!.out = 'BIGINT';
        if (type === 'TEXT') this.parts[end]!.out += ' COLLATE "C"';
    }

    /** The end of a function with its FILTER (...) and OVER (...). */
    private overEnd(end: number): number {
        while (this.up(end + 1) === 'FILTER' || this.up(end + 1) === 'OVER') end = this.up(end + 2) === '(' ? this.close(end + 2) : end + 2;
        return end;
    }

    /** A parameter or a constant: COLLATE "C" for text, unless a column gives it that; a parameter without any type is refused. */
    private value(i: number): void {
        const { kind, text } = this.parts[i]!;
        if (kind !== 'param' && kind !== 'text' || this.gone.has(i) || this.up(i - 1) === 'ESCAPE') return;
        const by = this.settled(i, kind === 'text');
        if (by === 'text' || by === 'nothing' && kind === 'text') this.asText(i);
        else if (by === 'nothing') this.refuse(`${text}, a value without a type: CAST(${text} AS TEXT) or CAST(${text} AS BIGINT)`);
    }
    private asText(i: number): void {
        const t = this.parts[i]!;
        this.texts.add(i);
        t.out = t.kind === 'param' ? `CAST(${t.out} AS text) COLLATE "C"` : `${t.out} COLLATE "C"`;
    }

    /**
     * What says how the value at i is read: something beside it, or that it is a part of a text. It is looked for from the value
     * outwards, as long as what stands around it is no more than the value itself. columns: only a column counts, not a constant.
     */
    private settled(i: number, columns: boolean): 'beside' | 'text' | 'nothing' {
        for (let from = i, to = i; ;) {
            [from, to] = this.around(from, to);
            const own = this.level(from, to).map((at) => this.up(at)), before = this.up(from - 1);
            if (own.includes('||')) return 'text';
            if (this.known(from, to, columns)) return 'beside';
            // ? IS NULL and a condition that is only a parameter have one meaning
            if (own.some((word) => COMPARES.has(word) || word === 'IN' || word === 'BETWEEN')) return 'nothing';
            if (own.includes('IS')) return own.at(-1) === 'NULL' ? 'beside' : 'nothing';
            if (['WHERE', 'ON', 'HAVING', 'AND', 'OR', 'NOT', 'WHEN', 'LIMIT', 'OFFSET'].includes(before)) return columns ? 'nothing' : 'beside';
            if (before === 'CASE') return 'nothing';
            if (before === 'THEN' || before === 'ELSE') {
                for (from--; this.up(from) !== 'CASE'; from--) if (this.up(from) === ')' || this.up(from) === 'END') from = this.close(from);
                to = this.close(from);
                continue;
            }
            const at = this.clauseAt(from), clause = this.up(at);
            if (clause === 'VALUES' || clause === 'SELECT') {
                // In an INSERT it is read as the column it goes to
                if (this.open(at) < 0 && this.level(0, at).some((word) => this.up(word) === 'INSERT')) return 'beside';
                return clause === 'SELECT' && !columns && this.sameColumn(at, from).some((other) => this.known(...other, columns)) ? 'beside' : 'nothing';
            }
            if (clause !== '(') return 'nothing';
            const name = this.kind(at - 1) === 'word' ? this.up(at - 1) : '';
            if (name === 'CAST' || name === 'COUNT') return 'beside';
            if (name === 'SUBSTR') return from > at + 1 ? 'beside' : 'text';
            if (name !== '' && !KEYWORDS.has(name)) {
                if (this.args(at).some((arg) => this.known(...arg, columns))) return 'beside';
                if (OF_TEXT.has(name) || OF_NUMBER.has(name) && name !== 'SUM') return 'text';
                from = at - 1;
            } else from = at;
            to = this.close(at);
        }
    }

    /** Whether something in this value gives it a type, or a column its order. */
    private known(from: number, to: number, columns: boolean): boolean {
        const own = this.level(from, to), between = own.find((i) => this.up(i) === 'BETWEEN');
        if (between === undefined) return own.some((i) => this.gives(i, columns));
        // a BETWEEN b AND c is a >= b AND a <= c: b says nothing about c
        const and = own.find((i) => this.bounds.has(i))!;
        return this.known(from, between - 1, columns) || this.known(between + 1, and - 1, columns) && this.known(and + 1, to, columns);
    }
    private gives(i: number, columns: boolean): boolean {
        const { kind, up } = this.parts[i]!, some = (values: [number, number][]): boolean => values.some((value) => this.known(...value, columns));
        if (kind === 'text' || kind === 'number' || up === '||') return !columns;
        if (up === 'CAST') return true;
        if (up === 'CASE') return some(this.branches(i));
        if (up === '(') {
            if (this.up(i + 1) === 'SELECT') return some(this.sameColumn(i + 1, i + 2));
            // The brackets of a function belong to its name; in a list each value is compared for itself
            return !(this.kind(i - 1) === 'word' && (!KEYWORDS.has(this.up(i - 1)) || ['CAST', 'FILTER', 'OVER'].includes(this.up(i - 1)))) && this.args(i).every((value) => this.known(...value, columns));
        }
        if (kind !== 'quoted' && (kind !== 'word' || KEYWORDS.has(up))) return false;
        if (this.up(i + 1) === '(') return OF_NUMBER.has(up) || OF_TEXT.has(up) && !columns ? !columns : some(this.args(i + 1));
        return !this.isAlias(i);
    }
    /** Whether the word at i is the name a value gets, as in SELECT 1 AS n or SELECT 1 n. */
    private isAlias(i: number): boolean {
        const before = this.parts[i - 1];
        return before !== undefined && (['AS', ')', 'END', 'NULL'].includes(before.up) || before.kind !== 'sign' && !KEYWORDS.has(before.up));
    }

    /** The parts from..to without what is in a bracket or a CASE: only where these begin. */
    private level(from: number, to: number): number[] {
        const own: number[] = [];
        for (let i = from; i <= to; i++) { own.push(i); if ((this.pair.get(i) ?? 0) > i) i = this.close(i); }
        return own;
    }
    private isEdge(i: number): boolean {
        const word = this.up(i), before = this.up(i - 1), isOther = (at: number): boolean => this.up(at) === 'DISTINCT' && ['IS', 'NOT'].includes(this.up(at - 1));
        if (this.bounds.has(i) || isOther(i) || word === 'FROM' && isOther(i - 1)) return false;
        if (word === 'NOT') return before !== 'IS' && !['IN', 'LIKE', 'BETWEEN'].includes(this.up(i + 1));
        return EDGES.has(word);
    }
    /** The whole value from..to is a part of, as far as the next bracket, comma or word that begins something else. */
    private around(from: number, to: number): [number, number] {
        if ((this.pair.get(to) ?? 0) > to) to = this.close(to);
        for (let i = from - 1; i >= 0; from = i--) { const begin = this.pair.get(i) ?? i; if (begin < i) i = begin; else if (this.isEdge(i)) break; }
        for (let i = to + 1; i < this.parts.length; to = i++) { const end = this.pair.get(i) ?? i; if (end > i) i = end; else if (this.isEdge(i)) break; }
        return [from, to];
    }
    /** What a CASE can give. */
    private branches(i: number): [number, number][] {
        return this.level(i + 1, this.close(i) - 1).filter((at) => ['THEN', 'ELSE'].includes(this.up(at))).map((at) => this.around(at + 1, at + 1));
    }
    /** The bracket i is in, or -1. */
    private open(i: number): number {
        for (i--; i >= 0 && this.up(i) !== '('; i--) if (this.up(i) === ')') i = this.close(i);
        return i;
    }
    /** What this SELECT and those joined to it by UNION give in the column that begins at from. */
    private sameColumn(select: number, from: number): [number, number][] {
        const isComma = (i: number): boolean => this.up(i) === ',', open = this.open(select), found: [number, number][] = [];
        const place = this.level(select, from - 1).filter(isComma).length, all = this.level(open + 1, (open < 0 ? this.parts.length : this.close(open)) - 1);
        for (const at of all.filter((i) => this.up(i) === 'SELECT')) {
            const next = all.find((i) => i > at && ['FROM', 'WHERE', 'UNION', 'EXCEPT', 'INTERSECT'].includes(this.up(i))) ?? Infinity;
            const first = place === 0 ? at : all.filter((i) => i > at && i < next && isComma(i))[place - 1];
            if (first !== undefined) found.push(this.around(first + 1, first + 1));
        }
        return found;
    }

    /** The word that begins the part of the query i is in; '(' inside a bracket without one. */
    private clause(i: number): string { return this.up(this.clauseAt(i)); }
    private clauseAt(i: number): number {
        for (i--; i >= 0; i--) {
            const word = this.up(i);
            if (word === ')') i = this.close(i);
            else if (['(', 'SELECT', 'FROM', 'WHERE', 'BY', 'HAVING', 'LIMIT', 'ON', 'SET', 'VALUES', 'RETURNING'].includes(word)) return i;
        }
        return -1;
    }

    /** COLLATE "C" for what lower() is put around, unless it is only a column. */
    private byBytes(from: number, to: number): void {
        const isValue = (i: number): boolean => ['param', 'text'].includes(this.kind(i)!) && !this.texts.has(i);
        if (from === to) { if (isValue(from)) this.asText(from); return; }
        for (let i = from; i <= to; i++) if (isValue(i)) { this.wrap(from, '(', to, ') COLLATE "C"'); return; }
    }

    /** LIKE looks at capitals in PostgreSQL and not in SQLite; and it knows \ as the sign for ESCAPE by itself. */
    private like(i: number): void {
        if (this.kind(i) !== 'word' || this.up(i) !== 'LIKE') return;
        const left = this.before(this.up(i - 1) === 'NOT' ? i - 1 : i), right = this.after(i + 1);
        if (this.up(left[0]) !== 'LOWER' || this.up(right[0]) !== 'LOWER') this.refuse('LIKE without lower() on both sides');
        if (this.up(right[1] + 1) !== 'ESCAPE') this.parts[right[1]]!.out += " ESCAPE ''";
    }

    /** Behind BETWEEN and before its AND, PostgreSQL takes COLLATE only in brackets. */
    private lowerBound(and: number): void {
        let from = and - 1;
        while (this.up(from) !== 'BETWEEN') from = (this.pair.get(from) ?? from) - 1;
        if (this.parts.slice(from + 1, and).some((t) => t.out.includes('COLLATE "C"'))) this.wrap(from + 1, '(', and - 1, ')');
    }

    private noCase(i: number): void {
        if (this.up(i) !== 'NOCASE' || this.up(i - 1) !== 'COLLATE') return;
        // SQLite takes it for what the CASE gives, too
        for (let at = i - 1; at >= 0 && this.up(at) !== 'SELECT'; at--) {
            if ((this.pair.get(at) ?? at) < at) at = this.close(at);
            else if (this.up(at) === 'CASE') this.refuse('COLLATE NOCASE in a CASE');
        }
        const own = this.before(i - 1), before = this.up(own[0] - 1), after = this.up(i + 1), sides = [own];
        if (COMPARES.has(before)) sides.push(this.before(own[0] - 1));
        else if (COMPARES.has(after)) sides.push(this.after(i + 2));
        else if (after === 'IN' || after === 'NOT' && this.up(i + 2) === 'IN') {
            const list = after === 'IN' ? i + 2 : i + 3;
            if (this.up(list) !== '(' || this.up(list + 1) === 'SELECT') this.refuse('COLLATE NOCASE beside a query');
            sides.push(...this.args(list));
        } else if (this.clause(i) !== 'BY' || !['BY', ','].includes(before) || !['', ',', ')', 'ASC', 'DESC', 'NULLS', 'LIMIT'].includes(after)) this.refuse('COLLATE NOCASE here');
        else {
            let [from, to] = own;
            while (this.up(from) === '(' && this.close(from) === to) { from++; to--; }
            if (from === to) this.sameName(from);
        }
        this.drop(i - 1, i);
        for (const [from, to] of sides) {
            if (this.lowered.has(from)) continue;
            this.lowered.add(from);
            this.byBytes(from, to);
            this.wrap(from, 'lower(', to, ')');
        }
    }

    /** ORDER BY Name means what the query gives as Name, but inside of lower() PostgreSQL takes the column of the table. */
    private sameName(own: number): void {
        const name = (i: number): string => (this.parts[i]?.text ?? '').replaceAll('"', '').toLowerCase();
        this.parts.forEach((_, i) => {
            if (i === own || name(i) !== name(own) || !this.isAlias(i)) return;
            const last = this.up(i - 1) === 'AS' ? i - 2 : i - 1, [from] = this.around(last, last);
            if (name(last) !== name(own) || this.start(last) !== from) this.refuse(`ORDER BY ${this.parts[own]!.text} COLLATE NOCASE, a name the query gives to something else`);
        });
    }

    /** The value that ends before i: a name, a parameter, a constant, a function or a bracket. */
    private before(i: number): [number, number] {
        let to = i - 1;
        if (this.up(to) === 'NOCASE') to -= 2;
        const from = this.start(to);
        return this.whole(from, to, this.up(from - 1));
    }
    private start(to: number): number {
        let from = this.pair.get(to) ?? to;
        if (this.up(to) === ')' && this.kind(from - 1) === 'word' && (!KEYWORDS.has(this.up(from - 1)) || this.up(from - 1) === 'CAST')) from--;
        while (this.up(from - 1) === '.') from -= 2;
        return from;
    }
    /** The value that begins at i. */
    private after(i: number): [number, number] {
        const to = this.end(i);
        return this.whole(i, to, this.up(to + 1));
    }
    private end(to: number): number {
        while (this.up(to + 1) === '.') to += 2;
        if ((this.pair.get(to) ?? 0) > to) return this.close(to);
        return this.up(to + 1) === '(' ? this.close(to + 1) : to;
    }
    private whole(from: number, to: number, beside: string): [number, number] {
        if (from < 0 || to >= this.parts.length || beside === '||' || RECKONS.has(beside)) this.refuse('a value put together beside LIKE or COLLATE NOCASE: put it in brackets');
        return [from, to];
    }
}
