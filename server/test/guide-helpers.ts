// For the test of the user guide's text (#200): a recorder in place of g (modules/guide/parts.ts) writes down every call of
// a text, so both languages are compared by what they use and no HTML is taken apart, and the rules for one text alone.
import { html, join, type Html } from '../src/pages/html.ts';
import type { Guide, SectionText, Text } from '../src/modules/guide/parts.ts';

/** What a section uses, each list in the order of the text. */
export interface Used {
    /** The headings: the id, or "-" for one without */
    readonly parts: string[];
    /** Columns x rows of each table, with a line of yes and no for each row that has them */
    readonly tables: string[];
    /** The number of steps of each list */
    readonly steps: string[];
    /** The commands, without the comments behind # */
    readonly code: string[];
    /** Notes and warnings */
    readonly notes: string[];
    readonly off: string[];
    /** The names of the pictures, and what their texts say */
    readonly pictures: string[];
    readonly alts: string[];
    readonly see: string[];
    readonly file: string[];
    /** The texts of the app: w() and each step of path() */
    readonly words: string[];
    /** Links whose own words are a plain text */
    readonly linked: string[];
    /** The markup of the text: a call that writes a word is the sign CALL, one that holds text gives it in a paragraph,
     *  a command its comments */
    readonly markup: string;
}
const CALL = '\u25a1';

/** The commands of a text without the comments behind #, which are translated. */
const commands = (text: string): string => text.split('\n').map((line) => line.replace(/(?:^|\s+)#.*$/, '')).join('\n');
const comments = (text: string): string[] => text.split('\n').flatMap((line) => /(?:^|\s)#(.*)$/.exec(line)?.[1] ?? []);

export function record(body: SectionText['body']): Used {
    const found = { parts: [], tables: [], steps: [], code: [], notes: [], off: [], pictures: [], alts: [], see: [], file: [], words: [], linked: [] } as Record<string, string[]>;
    const say = (list: string, what: string): Html => {
        found[list]!.push(what);
        return html`${CALL}`;
    };
    const blocks = (texts: readonly Text[]): Html => join(texts.map((text) => html`<p>${text}</p>`));
    const yes = html`${CALL}`, no = html`${CALL}`;
    const mark = (cell: Text): string => (cell === yes ? 'y' : cell === no ? 'n' : '.');
    const g: Guide = {
        yes, no,
        w: (text) => say('words', text),
        path: (...texts) => join(texts.map((text) => say('words', text))),
        file: (word) => say('file', word),
        see: (id, words) => {
            if (typeof words === 'string') found['linked']!.push(words);
            say('see', id);
            return words === undefined ? html`${CALL}` : html`${words}`;
        },
        part: (id, title) => {
            say('parts', id ?? '-');
            return html`<p>${title}</p>`;
        },
        steps: (items) => {
            say('steps', String(items.length));
            return blocks(items);
        },
        table: (head, rows) => {
            const marks = rows.map((row) => row.map(mark).join('')).filter((row) => /[yn]/.test(row));
            say('tables', [`${rows.map((row) => row.length === head.length ? '' : `row of ${row.length} `).join('')}${head.length} x ${rows.length}`, ...marks].join(' '));
            return blocks([...head, ...rows.flat()]);
        },
        note: (text) => {
            say('notes', 'note');
            return blocks([text]);
        },
        warn: (text) => {
            say('notes', 'warning');
            return blocks([text]);
        },
        code: (text) => html`${say('code', commands(text))}${blocks(comments(text))}`,
        picture: (name, alt) => {
            say('pictures', name);
            say('alts', alt);
            return blocks([alt]);
        },
        moduleOff: (key) => {
            say('off', key);
            return html``;
        },
    };
    const markup = body(g).toString();
    return { ...found, markup } as unknown as Used;
}

/** What one language of a section has and the other has not. */
export function differences(a: Used, b: Used): string[] {
    const inOrder = (['parts', 'tables', 'steps', 'code', 'notes', 'off', 'pictures'] as const).filter((list) => JSON.stringify(a[list]) !== JSON.stringify(b[list]))
        .map((list) => `${list}: ${a[list].join(', ') || 'none'} / ${b[list].join(', ') || 'none'}`);
    const asSet = (['see', 'file', 'words'] as const).flatMap((list) => {
        const [one, two] = [new Set(a[list]), new Set(b[list])];
        return [...one.symmetricDifference(two)].map((x) => `${list}: ${x} only in one language`);
    });
    return [...inOrder, ...asSet];
}

const unescape = (text: string): string => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');

/** What a text writes by hand and must not: names is the text catalog. A way to a page counts when one of its steps is a name. */
export function wrongMarkup({ markup, linked }: Used, names: ReadonlySet<string>): string[] {
    const tags = [...markup.matchAll(/<[^>]*>/g)].map(([tag]) => tag).filter((tag) => !/^<\/?(?:p|ul|li|strong|em|kbd|code)>$/.test(tag));
    const named = [...markup.matchAll(/<(strong|em|code)>([^<]*)<\/\1>/g)].filter(([, , text]) => unescape(text!).split(/→|&rarr;/).some((step) => names.has(step.trim()))).map(([whole]) => whole);
    return [...tags, ...named, ...linked.filter((words) => names.has(words)).map((words) => `see(..., '${words}')`)];
}

/** The rules of the German text: no Du or Sie, no "bitte", no sentence over 25 words. */
export function wrongGerman(title: string, markup: string): string[] {
    const text = [title, ...unescape(markup.replace(/<\/?(?:p|ul|li)>/g, '\n').replace(/<[^>]*>/g, '')).split('\n')];
    const spoken = text.flatMap((line) => [...line.matchAll(/(?<!\p{L})(?:Sie|Ihr\p{L}*|[Dd]u|[Dd]ir|[Dd]ich|[Dd]ein\p{L}*|[Bb]itte)(?!\p{L})/gu)].map(([word]) => word));
    const long = text.flatMap((line) => line.split(/(?<=[.!?])\s+/)).filter((sentence) => sentence.split(/\s+/).filter((word) => /[\p{L}\p{N}\u25a1]/u.test(word)).length > 25);
    return [...spoken, ...long];
}

/** The first tag that is closed wrongly or stands where a browser would move it: a paragraph holds no list, table or box. */
export function brokenHtml(page: string): string | null {
    const open: string[] = [];
    for (const [tag, end, name] of page.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/g)) {
        if (name === 'img') continue;
        if (end === '/') {
            if (open.pop() !== name) return tag;
        } else {
            if (open.includes('p') && /^(?:p|ul|ol|li|table|div|pre|h3)$/.test(name!)) return `${tag} in a paragraph`;
            if ((name === 'li') !== /^[uo]l$/.test(open.at(-1) ?? '')) return `${tag} in ${open.at(-1) ?? 'the section'}`;
            open.push(name!);
        }
    }
    return open.at(-1) ?? null;
}
