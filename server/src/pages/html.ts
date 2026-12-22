// The page kit's HTML (#65 step 8): tagged templates of hono/html, which escape every value (& < > " ') unless it is
// HTML already, and the few helpers that write something the templates must not build by hand. raw() is imported here
// and nowhere else (test/pages-lint.test.ts), so every piece of markup that is not escaped comes from this file:
//   - attrs: attributes whose presence depends on a value, as Razor's conditional attributes
//   - jsonData: a <script type="application/json"> block, JSON as .NET's default encoder writes it
//   - num: a number inside an on* handler
//   - localUrl: an address from data, kept only when it is local
//   - tHtml: a translated sentence that holds markup, its values escaped (HtmlTexts.THtml)
//   - renderParts, partsResponse: a page with many rows, rendered and sent in parts
// The rules every template keeps are in test/pages-lint.test.ts.
import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { html as honoHtml, raw } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { toJson, type Json } from '../lib/dotnet-json.ts';
import { format } from '../lib/texts.ts';
import { isLocalUrl } from '../signin/local-url.ts';
import { turn } from '../lib/event-loop.ts';

/** Markup that is escaped already: the result of html`...` and of the helpers here. */
export type Html = ReturnType<typeof raw>;

/** html`...` of hono/html, always synchronous: a page template gets no promise. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
    const out = honoHtml(strings, ...values);
    if (out instanceof Promise) throw new TypeError('a page template got a promise');
    return out;
}

/** Markup joined, as a list of rows. */
export const join = (parts: readonly Html[]): Html => raw(parts.join(''));

const NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Attributes whose presence depends on their value, each written as ` name="value"`: null, undefined and false leave
 * the attribute out (Razor's conditional attributes), true writes the bare name. Values are escaped.
 */
export function attrs(values: Readonly<Record<string, string | number | boolean | null | undefined>>): Html {
    let out = '';
    for (const [name, value] of Object.entries(values)) {
        if (!NAME.test(name)) throw new RangeError(`not an attribute name: ${name}`);
        if (value === null || value === undefined || value === false) continue;
        out += value === true ? ` ${name}` : html` ${raw(name)}="${String(value)}"`.toString();
    }
    return raw(out);
}

/**
 * A <script type="application/json"> block, its JSON written by .NET's default encoder (lib/dotnet-json.ts): < > & ' +
 * and everything outside printable ASCII as \uXXXX, so nothing in it can end the script. "</" is written "<\/" all the
 * same, should the encoder ever change.
 */
export function jsonData(id: string, value: Json): Html {
    if (!NAME.test(id)) throw new RangeError(`not an id: ${id}`);
    return raw(`<script type="application/json" id="${id}">${toJson(value, 'default').replaceAll('</', '<\\/')}</script>`);
}

/** A number written into an on* handler: only a finite number, never text. */
export function num(n: number): Html {
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new RangeError('not a finite number');
    return raw(String(n));
}

/** An address from data for href, src or action: kept when it is local (Url.IsLocalUrl), else nothing. */
export const localUrl = (url: string | null | undefined): string => (isLocalUrl(url) ? url : '');

/**
 * A translated sentence with markup in it (HtmlTexts.THtml): the sentence as it is, each value escaped unless it is
 * markup already. translated is the catalog's text of the literal (pages/texts.ts calls it). A number goes to format()
 * as it is, so only a whole number is written (its digits are the same in every language), as t() and tn() take them.
 */
export function tHtml(translated: string, values: readonly (string | number | Html)[]): Html {
    const filled = values.map((v) => (typeof v === 'number' ? v : html`${v}`.toString()));
    return raw(filled.length === 0 ? translated : format(translated, ...filled));
}

export interface PageAnswer {
    readonly status?: ContentfulStatusCode;
    readonly headers?: Readonly<Record<string, string>>;
}

/** The content type of a page, exactly as the .NET pages send it (hono would write UTF-8 in upper case). */
export const PAGE_TYPE = 'text/html; charset=utf-8';

export function pageResponse(c: Context, body: Html, answer: PageAnswer = {}): Response {
    return c.body(body.toString(), answer.status ?? 200, { ...answer.headers, 'Content-Type': PAGE_TYPE });
}

/** The pieces (a table row each, mostly) rendered in one go: 500 take a few milliseconds. */
const PIECES = 500;

/**
 * A large page as bytes, in parts that are never joined into one text: frame renders everything around the body, body
 * gives the body's markup in pieces. After every 500 pieces the event loop is free, and a request given up (signal)
 * stops the work with the signal's reason. The body's place in the frame is a comment with a random name: escaped text
 * holds no "<" and nobody can know the name, so it is there exactly once; if not, the page fails.
 */
export async function renderParts(frame: (body: Html) => Html, body: Iterable<Html>, signal?: AbortSignal): Promise<Uint8Array[]> {
    const mark = `<!--rows:${randomUUID()}-->`;
    const around = frame(raw(mark)).toString();
    const at = around.indexOf(mark);
    if (at === -1 || at !== around.lastIndexOf(mark)) throw new Error('the frame holds the place of the body not exactly once');
    const utf8 = new TextEncoder();
    const parts = [utf8.encode(around.slice(0, at))];
    let pieces: string[] = [];
    for (const piece of body) {
        pieces.push(piece.toString());
        if (pieces.length < PIECES) continue;
        parts.push(utf8.encode(pieces.join('')));
        pieces = [];
        await turn();
        signal?.throwIfAborted();
    }
    parts.push(utf8.encode(pieces.join('')), utf8.encode(around.slice(at + mark.length)));
    return parts;
}

/**
 * The parts of renderParts as an answer, one after the other, with the event loop free before each: a client that reads
 * fast would otherwise take them all in one step.
 */
export function partsResponse(c: Context, parts: readonly Uint8Array[], answer: PageAnswer = {}): Response {
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
            await turn();
            if (next < parts.length) controller.enqueue(parts[next++]!);
            else controller.close();
        },
    });
    return c.body(body, answer.status ?? 200, {
        ...answer.headers, 'Content-Type': PAGE_TYPE, 'Content-Length': String(parts.reduce((sum, part) => sum + part.byteLength, 0)),
    });
}
