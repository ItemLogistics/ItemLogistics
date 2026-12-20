// only-removed.mjs <git ref>: proof that a re-record of expected/ after a feature was removed (#65 step 7: 7a the usage
// message, 7b the AI assistant) only removed: whole files, whole records, and in a page record entries of its digest
// that belong to the removed feature. Compares every file of tests/contract/expected/ in the working tree with the same file at <git ref>
// and fails on any other difference: a file or record added, a record that changed in any other way, the order of the
// records, or a file not in the one-record-per-line form of lib/cases.mjs.
// A digest entry (an element of a top-level list of a page record's body: a button, a link, a form, ...) may go only
// when it contains one of MARKERS, compared case-sensitively as a whole substring of the entry (a form as its JSON
// text); the rest of the list must stay as it was, in its order. Never a bare word such as "usage", which also matches
// "Record usage". A marker in AT_END counts only at the end of the entry (a link). Two removed entries of the assistant
// carry no marker, so each has a shape rule (SHAPES): its exact JSON in one part of the digest, at most once per record,
// and only in a record that also lost an entry with the rule's marker. Every accepted difference is printed with what
// allowed it, so a review sees them; exit 1 on any other difference.
//   node tests/contract/only-removed.mjs <git ref>
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formatExpected } from './lib/cases.mjs';

// The exact markers of the removed feature. 7b, the AI assistant: the three buttons of its widget, the link to its
// settings section, its name in English and German, its settings. (7a, the usage message, had 'Usage message',
// 'PostHog' and 'usage-report'.)
export const MARKERS = ['#ai-chat-', 'section=ai', 'AI Assistant', 'KI-Assistent', 'module.ai.'];
/** Markers that count only at the end of an entry: a link to the assistant's settings section, not "section=ait". */
export const AT_END = new Set(['section=ai']);
/**
 * Entries without a marker that go with the feature: the widget's form (its input has no name) on every page that had
 * the widget, and the module's switch on the modules page, one of twelve equal forms.
 */
export const SHAPES = [
    { part: 'forms', entry: { method: 'get', action: null, fields: [] }, beside: '#ai-chat-' },
    {
        part: 'forms', entry: { method: 'post', action: '/Settings?handler=ToggleModule', fields: ['key', 'enabled', '__RequestVerificationToken'] },
        beside: 'section=ai',
    },
];

const textOf = entry => (typeof entry === 'string' ? entry : JSON.stringify(entry));
const markerOf = (text, markers) => markers.find(m => (AT_END.has(m) ? text.endsWith(m) : text.includes(m)));
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The entries `was` lost to become `now`, when `now` is `was` with some entries left out and the order kept (each
 * compared as JSON text); null otherwise.
 */
export function removedEntries(was, now) {
    const removed = [];
    let i = 0;
    for (const entry of was) {
        if (i < now.length && textOf(now[i]) === textOf(entry)) i++;
        else removed.push(entry);
    }
    return i === now.length ? removed : null;
}

/**
 * Why a changed record is still only a removal: one line per removed digest entry with its marker or shape rule, or a
 * problem. Status, type, location and every other field stay; only top-level lists of the body may lose entries.
 */
export function judgeRecord(was, now, markers = MARKERS, shapes = SHAPES) {
    const problem = reason => ({ accepted: [], problem: reason });
    if (!isRecord(was) || !isRecord(now)) return problem('not a recorded answer');
    const fields = Object.keys(was);
    if (fields.join() !== Object.keys(now).join()) return problem('other fields');
    for (const field of fields.filter(f => f !== 'body')) {
        if (JSON.stringify(was[field]) !== JSON.stringify(now[field])) return problem(`${field} changed`);
    }
    if (!isRecord(was.body) || !isRecord(now.body)) return problem('the body changed and is no page digest');
    const parts = Object.keys(was.body);
    if (parts.join() !== Object.keys(now.body).join()) return problem('other parts of the digest');
    const accepted = [], unmarked = [], found = new Set();
    for (const part of parts) {
        const before = was.body[part], after = now.body[part];
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        const removed = Array.isArray(before) && Array.isArray(after) ? removedEntries(before, after) : null;
        if (removed === null) return problem(`${part} changed beyond removed entries`);
        for (const entry of removed) {
            const marker = markerOf(textOf(entry), markers);
            if (!marker) {
                unmarked.push({ part, text: textOf(entry) });
                continue;
            }
            found.add(marker);
            accepted.push(`${part} lost ${textOf(entry)} (marker ${JSON.stringify(marker)})`);
        }
    }
    const used = new Set();
    for (const { part, text } of unmarked) {
        const rule = shapes.findIndex(r => r.part === part && JSON.stringify(r.entry) === text && found.has(r.beside) && !used.has(r));
        if (rule < 0) return problem(`${part} lost ${text}, which holds no marker`);
        used.add(shapes[rule]);
        accepted.push(`${part} lost ${text} (shape rule ${rule + 1}, beside ${JSON.stringify(shapes[rule].beside)})`);
    }
    return accepted.length ? { accepted, problem: null } : problem('changed, but no entry was removed');
}

/**
 * One file of expected/: the text at the ref (or null when the file is new) and now (or null when it is gone).
 * Returns the accepted differences as lines and the problems.
 */
export function compareFile(file, wasText, nowText, markers = MARKERS, shapes = SHAPES) {
    const accepted = [], problems = [];
    if (wasText === null) return { accepted, problems: [`${file}: a file was added`] };
    if (nowText === null) return { accepted: [`${file}: file deleted`], problems };
    let was, now;
    try {
        was = JSON.parse(wasText);
        now = JSON.parse(nowText);
    } catch (e) {
        return { accepted, problems: [`${file}: ${e.message}`] };
    }
    if (formatExpected(now) !== nowText) problems.push(`${file}: not in the one-record-per-line form`);
    const kept = Object.keys(was).filter(key => key in now);
    const added = Object.keys(now).filter(key => !(key in was));
    for (const key of added) problems.push(`${file}: record ${key} was added`);
    if (added.length === 0 && Object.keys(now).join('\n') !== kept.join('\n')) problems.push(`${file}: the records are in another order`);
    // Deleted records, one line per case (the part before the first |) with its count
    const deleted = new Map();
    for (const key of Object.keys(was).filter(k => !(k in now))) {
        const name = key.split('|')[0];
        deleted.set(name, (deleted.get(name) ?? 0) + 1);
    }
    for (const [name, count] of deleted) accepted.push(`${file}: ${count} records of ${name} deleted`);
    for (const key of kept) {
        if (JSON.stringify(was[key]) === JSON.stringify(now[key])) continue;
        const verdict = judgeRecord(was[key], now[key], markers, shapes);
        if (verdict.problem) problems.push(`${file}: ${key}: ${verdict.problem}`);
        else for (const line of verdict.accepted) accepted.push(`${file}: ${key}: ${line}`);
    }
    return { accepted, problems };
}

function main(ref) {
    if (!ref) {
        console.error('usage: node tests/contract/only-removed.mjs <git ref>');
        process.exit(2);
    }
    const dir = new URL('expected/', import.meta.url);
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const at = file => execFileSync('git', ['-C', root, 'show', `${ref}:tests/contract/expected/${file}`],
        { encoding: 'utf8', maxBuffer: 1 << 28 });
    const listed = execFileSync('git', ['-C', root, 'ls-tree', '--name-only', `${ref}:tests/contract/expected/`], { encoding: 'utf8' })
        .split('\n').filter(Boolean);
    const files = readdirSync(dir);
    const names = [...new Set([...listed, ...files])].sort();
    let accepted = 0;
    const problems = [];
    for (const file of names) {
        const was = listed.includes(file) ? at(file) : null;
        const now = files.includes(file) ? readFileSync(new URL(file, dir), 'utf8') : null;
        if (was === now) continue;
        const result = compareFile(file, was, now);
        for (const line of result.accepted) console.log(`accepted ${line}`);
        accepted += result.accepted.length;
        problems.push(...result.problems);
    }
    for (const p of problems) console.error(`FAIL ${p}`);
    if (problems.length) process.exit(1);
    console.log(`only-removed: ${accepted} differences accepted in ${names.length} files compared with ${ref}; nothing else changed`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv[2]);
