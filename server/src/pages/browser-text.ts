// The scripts of the pages are written in TypeScript (server/browser, modules/<key>/js) and served as JavaScript: the types
// are taken out and nothing else is changed, so names, comments, quotes and lines stay as they were written (#336). In the
// repository the server does this while it reads a file, there is no build step; the package holds the result
// (.forgejo/scripts/browser-scripts.ts).
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const BLANK = /\s/, WORD = /[\w$\u0080-\uffff]/;
/** A line that ends with a comment for sure, and the code before it: no "/" but in simple texts, and no template around it. */
const COMMENT_BEHIND = /^((?:[^'"`/]|'[^'\\]*'|"[^"\\]*")*)\/\/[^`]*$/;

/** The source with blanks in place of its types. Node warns once that the function is experimental; nobody can act on that line. */
function blanked(source: string): string {
    const { emitWarning } = process;
    process.emitWarning = () => {};
    try {
        return stripTypeScriptTypes(source);
    } finally {
        process.emitWarning = emitWarning;
    }
}

/**
 * Whether the code above a place is finished for sure, so that nothing below can join it. Comments right before the place are
 * skipped. Where it is not clear what is a comment, such as after a regular expression, the code counts as open: a ";" too
 * many does no harm, one too few joins two statements.
 */
function finished(lines: readonly string[]): boolean {
    for (let text = lines.join('\n').trimEnd(); ;) {
        const start = text.lastIndexOf('\n') + 1, line = text.slice(start), code = COMMENT_BEHIND.exec(line)?.[1];
        if (text.endsWith('*/')) {
            const before = text.slice(0, -2), opens = before.lastIndexOf('/*'), closed = before.lastIndexOf('*/');
            // Two openings: which of them is the comment is not clear
            if (opens <= closed || before.indexOf('/*', closed + 1) !== opens) return false;
            text = text.slice(0, opens).trimEnd();
        } else if (code !== undefined) text = text.slice(0, start + code.length).trimEnd();
        else return text === '' || (/[;{]$/.test(line) && !/\/[/*]/.test(line));
    }
}
/** The code below a place, without the blanks and comments right after it. */
const codeBelow = (lines: readonly string[]): string => lines.join('\n').replace(/^(?:\s|\/\/.*|\/\*[^]*?\*\/)+/, '');

/** One line without its types; null when it held nothing else. own: a ";" that Node wrote is all that is left of it. */
function plainLine(source: string, blank: string): { text: string; own: boolean } | null {
    const goes = (i: number): boolean => BLANK.test(blank[i]!) && !BLANK.test(source[i]!);
    let text = '', taken = false, written = false;
    for (let i = 0; i < blank.length;) {
        if (!goes(i)) {
            written ||= blank[i] === ';' && source[i] !== ';';
            text += blank[i++];
            continue;
        }
        let end = i + 1;
        for (let j = end; j < blank.length && BLANK.test(blank[j]!); j++) if (goes(j)) end = j + 1;
        const type = source.slice(i, end);
        taken = true;
        i = end;
        if (/^(?:as|satisfies)\b/.test(type)) text = text.replace(/\s$/, '');
        // At the start of a line ("private x") and of a list ("(this: X, a)") the blank after it goes, too
        if (/(?:^|\()\s*$/.test(text)) while (i < blank.length && !goes(i) && BLANK.test(blank[i]!)) i++;
        if (i >= blank.length || blank.slice(i).trim() === '') text = text.trimEnd();
        else if (WORD.test(text.at(-1) ?? '') && WORD.test(blank[i]!)) text += ' ';
    }
    return taken && text.trim() === '' ? null : { text, own: written && text.trim() === ';' };
}

/** The JavaScript of a script written in TypeScript. Throws on a syntax error, and on syntax that is more than a type. */
export function plainScript(source: string): string {
    const blank = blanked(source);
    if (blank.length !== source.length) throw new Error(`the types cannot be taken out: ${source.length} characters became ${blank.length}`);
    if (blank === source) return source;
    const from = source.split('\n'), to = blank.split('\n');
    const lines = from.flatMap((line, i) => plainLine(line, to[i]!) ?? []), texts = lines.map((line) => line.text);
    // Node writes ";" in place of some types, so that the lines around them do not join. Where they cannot, it goes
    return texts.filter((_, i) => !(lines[i]!.own && (finished(texts.slice(0, i)) || /^[\w$}]/.test(codeBelow(texts.slice(i + 1)))))).join('\n');
}

/** What is served for a file: a script without its types, any other file as it is. */
export function webBytes(path: string): Buffer<ArrayBuffer> {
    const bytes = readFileSync(path);
    return path.endsWith('.ts') ? Buffer.from(plainScript(bytes.toString('utf8'))) : bytes;
}
