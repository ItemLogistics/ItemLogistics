// The page fingerprint (#65 step 8): a whole page, its scripts and attributes included, reduced to tokens that do not
// change from run to run, and split into the frame (the shell) and the parts a page puts into it. The digest of
// lib/digest.mjs drops scripts, attributes, data rows and order; a copy of the frame in another server breaks exactly
// there, so the pages that move keep this record too (cases with `fingerprint`, see lib/cases.mjs).
//
// Normalized: the HTML is cut into tokens (tags, attributes, text, comments); comments are dropped, entities decoded,
// white space in texts and attribute values collapsed, empty texts dropped, attributes sorted by name (a bare one is
// name=""), a "/" at the end of a tag ignored; the bodies of <script> and <style> are kept with their white space
// collapsed. Every text and value is masked as an answer is (lib/mask.mjs), and also: the footer's year (<year>), the
// request id of the error page (<trace>) and the values of data-account, data-keep and data-forget (<acct>). One token per line:
// `<tag a="v">`, `</tag>`, or a text as a JSON string.
//
// Split: the shell is everything but the inside of the first <main> ({{body}}) and what follows the last script of the
// frame (scanner.js signed in, else pwa.js) up to </body> ({{scripts}}), and but what the frame takes from the page and
// the sign-in (framePage: the title, the active link, the return address of the language links, the user's name), kept
// in the record as page. A page without the frame (its template never calls layout()) is fingerprinted whole: the page is the shell, body and scripts are "".
//
// Options (the `fingerprint` of a case):
//   whole         no split, see above
//   bodyHashOnly  keep only the hash of the body (of the whole page with whole): the record shows that the frame left it
//                 alone, nobody needs to read it. It is hashed with every run of digits as "#", so that a count of days,
//                 a size or a date does not change it from day to day. Such a hash starts with "#" and has no file.
//   maskTimes     for fixtures relative to the clock: the datetime of <time class="js-dt"> and its fallback text become
//                 <time> (mask.mjs already masks the dates and times in them, but not "Mar 3" or "3 PM"), and in the
//                 dashboard's checked-out rows (#co-tbody) a count of days above 30 in the fifth cell (the days out of
//                 the seed's checkouts, which grow by one every day) becomes <days>, those rows in text order
//                 (sortOldCheckouts)
//   dropOptions   the id or name of a <select> whose options are left out (the time zones of the setup page and of
//                 Settings: from the machine, labelled and ordered by the offset of the day)
//   maskPort      a text of four or five digits only is <port>: the listening port on the network tab of Settings
//   maskDays, relative, keepYear, relativeExpiry  dates and counts relative to the day of the run (lib/report-masks.mjs)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { decodeEntities } from './digest.mjs';
import { maskText } from './mask.mjs';
import { maskReport, maskSortDay } from './report-masks.mjs';

// The named entities the pages write beyond those of the digest, so that "&copy;" and "©" read the same
const MORE = { copy: '©', hellip: '…', mdash: '—', ndash: '–', middot: '·', minus: '−', rarr: '→', larr: '←', rsaquo: '›',
    lsaquo: '‹', raquo: '»', laquo: '«', times: '×', bull: '•', reg: '®', trade: '™', euro: '€' };
const decode = s => decodeEntities(s.replace(/&([a-zA-Z]+);/g, (all, name) => MORE[name] ?? all));
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG = /<!([a-zA-Z][^>]*)>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

// The tags and texts of markup without comments and raw bodies.
function markup(html, out) {
    let at = 0;
    for (const m of html.matchAll(TAG)) {
        if (m.index > at) out.push({ t: 'text', text: html.slice(at, m.index) });
        at = m.index + m[0].length;
        if (m[1] !== undefined) out.push({ t: 'doctype', text: m[1].trim().replace(/\s+/g, ' ').toLowerCase() });
        else if (m[2] !== undefined) out.push({ t: 'close', name: m[2].toLowerCase() });
        else out.push({
            t: 'open', name: m[3].toLowerCase(),
            attrs: [...m[4].replace(/\/\s*$/, '').matchAll(ATTR)].map(a => [a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? '')]),
        });
    }
    if (html.length > at) out.push({ t: 'text', text: html.slice(at) });
}

// The index after the ">" that ends the tag starting at start (quotes respected).
function tagEnd(html, start) {
    let quote = null;
    for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (quote) { if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') return i + 1;
    }
    return html.length;
}

// tokenize(html): [{ t: 'doctype' | 'open' | 'close' | 'text' | 'raw', name, attrs: [[name, value]], text }]. Comments
// and the bodies of <script> and <style> are cut out first, so a "<" in a script never starts a tag.
export function tokenize(html) {
    // Only A to Z: toLowerCase() of the whole text can make it longer ("İ"), and its positions are used in html
    const lower = html.replace(/[A-Z]+/g, letters => letters.toLowerCase());
    const out = [];
    let at = 0, from = 0;
    for (;;) {
        const next = ['<!--', '<script', '<style'].map(s => [s, lower.indexOf(s, from)]).filter(([, i]) => i >= 0)
            .sort((a, b) => a[1] - b[1])[0];
        if (!next) break;
        const [mark, start] = next;
        if (mark !== '<!--' && /[\w:-]/.test(html[start + mark.length] ?? '')) { from = start + 1; continue; }
        markup(html.slice(at, start), out);
        if (mark === '<!--') {
            const end = html.indexOf('-->', start + 4);
            at = from = end < 0 ? html.length : end + 3;
            continue;
        }
        const open = tagEnd(html, start);
        markup(html.slice(start, open), out);
        const close = lower.indexOf(`</${mark.slice(1)}`, open);
        const stop = close < 0 ? html.length : close;
        if (stop > open) out.push({ t: 'raw', text: html.slice(open, stop) });
        at = from = stop;
    }
    markup(html.slice(at), out);
    return out;
}

// White space as HTML counts it: a U+2028 in a text stays (written as \u2028, like U+2029, so a part file keeps one
// token per line in every editor)
const collapse = s => s.replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');
const quote = v => JSON.stringify(v).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const TRACE = /\b[0-9A-Z]{13}:[0-9A-F]{8}\b/g;
const ACCOUNT_ATTRS = new Set(['data-account', 'data-keep', 'data-forget']);
const attrOf = (token, name) => token.attrs?.find(([n]) => n === name)?.[1] ?? null;
const hasClass = (token, cls) => (attrOf(token, 'class') ?? '').split(/\s+/).includes(cls);
const byName = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

// normalize(html, options): the lines of the page, one token per line, and the marks of the split: { lines, main:
// [open, close] (the lines of the first <main> and of its end), frameEnd (the line after the </script> of the frame's
// last script), bodyEnd (the line of </body>) }; -1 where there is none.
export function normalize(html, options = {}) {
    const mask = s => maskText(collapse(s).replace(TRACE, '<trace>'), options);
    const lines = [], stack = [], main = [-1, -1], frame = { pwa: -1, scanner: -1 };
    let mainDepth = -1, bodyEnd = -1, dropping = 0;
    const inside = test => stack.some(test);
    for (const tok of tokenize(html)) {
        if (tok.t === 'doctype') { lines.push(`<!${tok.text}>`); continue; }
        if (tok.t === 'open') {
            if (dropping) { if (!VOID.has(tok.name)) dropping++; continue; }
            if (tok.name === 'option' && options.dropOptions
                && inside(s => s.name === 'select' && [attrOf(s, 'id'), attrOf(s, 'name')].includes(options.dropOptions))) {
                dropping = 1;
                continue;
            }
            const timeEl = options.maskTimes && tok.name === 'time' && hasClass(tok, 'js-dt');
            const attrs = [...tok.attrs].sort(byName).map(([n, v]) => {
                let value = mask(v);
                if (ACCOUNT_ATTRS.has(n)) value = '<acct>';
                if (timeEl && n === 'datetime') value = '<time>';
                if (options.relativeExpiry && tok.name === 'td' && n === 'data-sort') value = maskSortDay(value);
                return `${n}=${quote(value)}`;
            });
            if (tok.name === 'main' && main[0] < 0) { main[0] = lines.length; mainDepth = stack.length; }
            if (tok.name === 'script') {
                const src = (attrOf(tok, 'src') ?? '').split('?')[0];
                if (src === '/js/scanner.js') frame.scanner = lines.length;
                if (src === '/js/pwa.js') frame.pwa = lines.length;
            }
            lines.push(`<${[tok.name, ...attrs].join(' ')}>`);
            if (tok.name === 'tr') stack.cells = 0;
            if (tok.name === 'td') stack.cells = (stack.cells ?? 0) + 1;
            if (!VOID.has(tok.name)) stack.push({ ...tok, cell: tok.name === 'td' ? stack.cells : 0 });
            continue;
        }
        if (tok.t === 'close') {
            if (dropping) { dropping--; continue; }
            if (VOID.has(tok.name)) continue;
            const at = stack.map(s => s.name).lastIndexOf(tok.name);
            if (at >= 0) stack.length = at;
            if (tok.name === 'main' && main[0] >= 0 && main[1] < 0 && at === mainDepth) main[1] = lines.length;
            if (tok.name === 'body' && bodyEnd < 0) bodyEnd = lines.length;
            lines.push(`</${tok.name}>`);
            continue;
        }
        if (dropping) continue;
        let text = tok.t === 'raw' ? mask(tok.text) : mask(maskReport(collapse(decode(tok.text)), options, stack));
        if (!text) continue;
        if (options.maskPort && /^\d{4,5}$/.test(text)) text = '<port>';
        if (inside(s => s.name === 'footer')) text = text.replace(/\b(?:19|20)\d{2}\b/g, '<year>');
        if (options.maskTimes) {
            if (inside(s => s.name === 'time' && hasClass(s, 'js-dt'))) text = '<time>';
            if (inside(s => s.name === 'tbody' && attrOf(s, 'id') === 'co-tbody') && stack.at(-1)?.cell === 5
                && /^\d+$/.test(text) && Number(text) > 30) text = '<days>';
        }
        lines.push(quote(text));
    }
    if (options.maskTimes) sortOldCheckouts(lines);
    const script = frame.scanner >= 0 ? frame.scanner : frame.pwa;
    const frameEnd = script < 0 ? -1 : lines.indexOf('</script>', script) + 1;
    return { lines, main, frameEnd, bodyEnd };
}

// The checked-out rows of the dashboard that maskTimes gave <days> come from the seed, many with the same checkout time.
// .NET orders the rows by the days out, read from the clock once per row while it sorts, so rows of the same time come
// in any order; each run of such rows is put in text order. The rows of the run's own fixtures keep their order.
function sortOldCheckouts(lines) {
    const start = lines.indexOf('<tbody id="co-tbody">');
    if (start < 0) return;
    const end = lines.indexOf('</tbody>', start);
    const rows = [];
    for (let i = start + 1; i < end; i++) {
        if (!lines[i].startsWith('<tr')) continue;
        const close = lines.indexOf('</tr>', i);
        rows.push(lines.slice(i, close + 1));
        i = close;
    }
    if (rows.flat().length !== end - start - 1) return;
    const old = row => row.includes('"<days>"');
    const sorted = [];
    for (let i = 0; i < rows.length;) {
        let j = i;
        while (j < rows.length && old(rows[j]) === old(rows[i])) j++;
        const run = rows.slice(i, j);
        sorted.push(...(old(rows[i]) ? run.sort((a, b) => (a.join('\n') < b.join('\n') ? -1 : 1)) : run));
        i = j;
    }
    lines.splice(start + 1, end - start - 1, ...sorted.flat());
}

// utcTimes(html, stamps): the <time class="js-dt"> of the page whose datetime is one of stamps (database times, as
// "2025-03-03 14:05:09.1239"), unmasked and in page order: [{ fmt, datetime, text }]. The fingerprint masks every date
// and time, so this keeps the fixed formats of the fallback text and of datetime (milliseconds cut, "Z") on record.
export function utcTimes(html, stamps) {
    const wanted = new Set(stamps.map(s => s.slice(0, 19).replace(' ', 'T')));
    const out = [];
    let open = null;
    for (const tok of tokenize(html)) {
        if (tok.t === 'open' && tok.name === 'time' && hasClass(tok, 'js-dt') && wanted.has((attrOf(tok, 'datetime') ?? '').slice(0, 19)))
            out.push(open = { fmt: attrOf(tok, 'data-fmt'), datetime: attrOf(tok, 'datetime'), text: '' });
        else if (tok.t === 'close' && tok.name === 'time') open = null;
        else if (open && tok.t === 'text') open.text += decode(tok.text);
    }
    return out.map(t => ({ ...t, text: collapse(t.text) }));
}

export const BODY = '{{body}}', SCRIPTS = '{{scripts}}';
const hashOf = lines => createHash('sha256').update(lines.join('\n') + '\n').digest('hex').slice(0, 12);
// The hash of a part nobody reads: digits do not count (see bodyHashOnly)
const looseHash = lines => `#${hashOf(lines.map(l => l.replace(/\d+/g, '#')))}`;

// fingerprint(html, options): { record: { shell, body, scripts }, parts: [{ dir, hash, lines }] }, dir 'shells' or
// 'fragments'. Throws for a page that has no frame to split and is not whole.
export function fingerprint(html, options = {}) {
    const { lines, main, frameEnd, bodyEnd } = normalize(html, options);
    const parts = [];
    const part = (dir, list, hashOnly) => {
        if (hashOnly) return looseHash(list);
        const hash = hashOf(list);
        parts.push({ dir, hash, lines: list });
        return hash;
    };
    if (options.whole) return { record: { shell: part('shells', lines, options.bodyHashOnly), body: '', scripts: '' }, parts };
    if (main[0] < 0 || main[1] < 0 || frameEnd <= 0 || bodyEnd < frameEnd || main[1] > frameEnd)
        throw new Error('no frame to split (a <main>, the frame\'s last script and </body>); a page without the frame is whole');
    const { shell, page } = framePage([...lines.slice(0, main[0] + 1), BODY, ...lines.slice(main[1], frameEnd), SCRIPTS,
        ...lines.slice(bodyEnd)]);
    return {
        record: {
            shell: part('shells', shell),
            body: part('fragments', lines.slice(main[0] + 1, main[1]), options.bodyHashOnly),
            scripts: part('fragments', lines.slice(frameEnd, bodyEnd)),
            page,
        },
        parts,
    };
}

export const TITLE = '{{title}}', RETURN = '{{return}}', USER_MENU = '{{user-menu}}', USER_NAME = '{{user-name}}';
const LANGUAGE_LINK = /( href="\/language\/[^"?]*\?returnUrl=)([^"]*)"/;
const ACTIVE_LINK = /^<a (?:.* )?class="([^"]*)"(?: .*)? href="(\/[^"]*)"/;
// What marks the link of the open page for a screen reader, on a link that is marked active too
const CURRENT = ' aria-current="page"';
const LINE_ATTR = / ([^\s=]+)=("(?:[^"\\]|\\.)*")/g;

// framePage(shell): the shell with what the frame takes from the page and the sign-in lifted out, so that one shell
// serves every page and every user of a role, language and module state: the title (the text in <title>, {{title}}),
// the page the language links return to ({{return}}), the links marked active (the class "active" taken off a link to
// a page, and its aria-current="page"), and the signed-in user's name: the text of the user menu (the first <span class="dropdown-header">,
// {{user-menu}}) and data-name of #scan-list-box ({{user-name}}). They are kept in the record as page: { title,
// active: [hrefs], returnUrl[, user: { menu, name }] } (user only when the frame shows a name, each null where it does
// not), so they are compared all the same.
export function framePage(lines) {
    const page = { title: null, active: [], returnUrl: null };
    const user = { menu: null, name: null };
    let menuSeen = false;
    const shell = lines.map((line, i) => {
        if (lines[i - 1] === '<title>' && line.startsWith('"')) {
            page.title = JSON.parse(line);
            return JSON.stringify(TITLE);
        }
        if (lines[i - 1] === '<span class="dropdown-header">' && line.startsWith('"') && !menuSeen) {
            menuSeen = true;
            user.menu = JSON.parse(line);
            return JSON.stringify(USER_MENU);
        }
        let out = line;
        if (out.startsWith('<div ')) {
            const attrs = [...out.matchAll(LINE_ATTR)];
            const name = attrs.find(a => a[1] === 'data-name');
            if (name && attrs.some(a => a[1] === 'id' && JSON.parse(a[2]) === 'scan-list-box')) {
                user.name = JSON.parse(name[2]);
                out = out.replace(name[0], ` data-name=${JSON.stringify(USER_NAME)}`);
            }
        }
        const back = out.match(LANGUAGE_LINK);
        if (back) {
            if (page.returnUrl !== null && page.returnUrl !== back[2]) throw new Error(`language links return to ${page.returnUrl} and ${back[2]}`);
            page.returnUrl = back[2];
            out = out.replace(LANGUAGE_LINK, `$1${RETURN}"`);
        }
        const link = out.match(ACTIVE_LINK);
        if (link && link[1].split(' ').includes('active')) {
            page.active.push(link[2]);
            out = out.replace(`class="${link[1]}"`, `class="${link[1].split(' ').filter(c => c !== 'active').join(' ')}"`).replace(CURRENT, '');
        }
        return out;
    });
    if (user.menu !== null || user.name !== null) page.user = user;
    return { shell, page };
}

// The parts the runs of one process made, '<dir>/<hash>' -> lines (saveParts writes them).
export const PARTS = new Map();
// The asset versions the runs met: path -> Set of ?v= values (expected/assets.json: those of phase A and of the first-run
// page; the pages of phase B link none other, see assetsOutside).
export const ASSETS = new Map();
// The key of the first-run page's asset versions in expected/first-run.json
export const FIRST_RUN_ASSETS = 'setup-assets|anonymous|en';

// collectAssets(html, into): every href and src with ?v= of the raw page, path -> Set of values.
export function collectAssets(html, into = ASSETS) {
    for (const m of html.matchAll(/\b(?:href|src)\s*=\s*"([^"?]+)\?v=([^"&]+)"/g)) {
        if (!into.has(m[1])) into.set(m[1], new Set());
        into.get(m[1]).add(decode(m[2]));
    }
    return into;
}

// assetsRecord(assets): the asset versions met, { path: version } sorted by path (expected/assets.json, the fixture of
// the asset test of #65 step 8c). Throws when a path was linked with two versions: every page must link one file alike.
export function assetsRecord(assets = ASSETS) {
    const twice = [...assets].filter(([, values]) => values.size !== 1).map(([path, values]) => `${path}: ${[...values].join(', ')}`);
    if (twice.length) throw new Error(`asset paths linked with more than one ?v=: ${twice.join('; ')}`);
    return Object.fromEntries([...assets.keys()].sort().map(path => [path, [...assets.get(path)][0]]));
}

// addAssets(record, into): the versions of an assets record ({ path: version }) added to into, as if a page had linked
// them: phase A adds those of the first-run page (first-run.json, recorded by first-admin.mjs in a process of its own).
export function addAssets(record = {}, into = ASSETS) {
    for (const [path, version] of Object.entries(record)) collectAssets(`src="${path}?v=${version}"`, into);
    return into;
}

// assetsOutside(expected, assets): the paths met whose version is not the one of expected (expected/assets.json), as
// texts; phase B checks its pages with it, as they link only what phase A records.
export const assetsOutside = (expected, assets = ASSETS) => [...assets]
    .filter(([path, values]) => values.size !== 1 || expected[path] !== [...values][0])
    .map(([path, values]) => `${path}: ${[...values].join(', ')} (recorded: ${expected[path] ?? 'none'})`);

// fingerprintAnswer({ status, text }, options): the record of a fingerprint case, { status, type, fingerprint }; its
// parts go into PARTS and its asset versions into ASSETS.
export function fingerprintAnswer({ status, text }, options = {}) {
    const { record, parts } = fingerprint(text, options);
    for (const p of parts) PARTS.set(`${p.dir}/${p.hash}`, p.lines);
    collectAssets(text);
    return { status, type: 'text/html', fingerprint: record };
}

const contractDir = new URL('../', import.meta.url), expectedDir = new URL('expected/', contractDir);
export const PART_DIRS = ['shells', 'fragments'];

// referencedParts(records): the part files ('<dir>/<hash>') the fingerprints in any of the records name.
export function referencedParts(records) {
    const found = new Set();
    const walk = v => {
        if (v === null || typeof v !== 'object') return;
        if (v.fingerprint && typeof v.fingerprint === 'object') {
            const { shell, body, scripts } = v.fingerprint;
            for (const [dir, hash] of [['shells', shell], ['fragments', body], ['fragments', scripts]])
                if (typeof hash === 'string' && hash && !hash.startsWith('#')) found.add(`${dir}/${hash}`);
        }
        for (const x of Object.values(v)) walk(x);
    };
    walk(records);
    return found;
}

// handMadeParts(): the parts the new answers of the intended changes name: page bodies written by hand from the recorded
// ones. Their hashes are read from the text of changes.mjs and changes-*.mjs, not from the entries: some of those are made
// from the records in expected/ and cannot be loaded while a recording replaces these.
export const handMadeParts = () => readdirSync(contractDir).filter(f => /^changes(-[a-z]+)?\.mjs$/.test(f))
    .flatMap(f => [...readFileSync(new URL(f, contractDir), 'utf8').matchAll(/'([0-9a-f]{12})'/g)].map(m => `fragments/${m[1]}`));

// wantedParts(): the part files that belong into expected/: those the records there name, and the hand-made ones.
export const wantedParts = () => new Set([...referencedParts(allExpected()), ...handMadeParts()]);

// The records of every file in expected/, for referencedParts.
export const allExpected = () => readdirSync(expectedDir).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(readFileSync(new URL(f, expectedDir), 'utf8')));

// saveParts(): writes the parts of PARTS that belong into expected/ (wantedParts), and removes the other part files.
export function saveParts() {
    const wanted = wantedParts();
    for (const dir of PART_DIRS) mkdirSync(new URL(`${dir}/`, expectedDir), { recursive: true });
    for (const name of wanted)
        if (PARTS.has(name)) writeFileSync(new URL(`${name}.txt`, expectedDir), PARTS.get(name).join('\n') + '\n');
    for (const dir of PART_DIRS)
        for (const f of readdirSync(new URL(`${dir}/`, expectedDir)))
            if (!wanted.has(`${dir}/${f.replace(/\.txt$/, '')}`)) rmSync(new URL(`${dir}/${f}`, expectedDir));
}

// partDiff(expected, actual): which parts of two fingerprint records differ, with the first line that differs from
// the recorded part file, for the message of a failed compare.
export function partDiff(expected, actual) {
    const out = [];
    for (const [key, dir] of [['shell', 'shells'], ['body', 'fragments'], ['scripts', 'fragments']]) {
        const was = expected?.[key], now = actual?.[key];
        if (was === now) continue;
        out.push(`${key}: ${was} -> ${now}`);
        const file = new URL(`${dir}/${was}.txt`, expectedDir);
        const lines = PARTS.get(`${dir}/${now}`);
        if (!was || was.startsWith('#') || !lines || !existsSync(file)) continue;
        const old = readFileSync(file, 'utf8').split('\n');
        const differs = lines.findIndex((l, i) => l !== old[i]);
        const at = differs < 0 ? lines.length : differs;
        out.push(`  line ${at + 1}: - ${old[at] ?? '(end)'}`, `  line ${at + 1}: + ${lines[at] ?? '(end)'}`);
    }
    if (JSON.stringify(expected?.page) !== JSON.stringify(actual?.page))
        out.push(`page: ${JSON.stringify(expected?.page)} -> ${JSON.stringify(actual?.page)}`);
    return out.join('\n');
}
