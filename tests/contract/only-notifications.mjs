// only-notifications.mjs <git ref>: proof that a re-record of expected/ only added rows of the table Notifications (#65
// step 6c: .NET and Node queue each push and webhook as a row of it, recorded as the target of step 10), and that no
// other line of expected/ changed. Compares every file of tests/contract/expected/ in the working tree with the same
// file at <git ref>, as text: the same files, the same number of lines, and every line that differs is the line of
// <git ref> byte for byte once one `"Notifications":{"added":[...]}` part (with its comma) is cut out of it. Each
// added row has exactly the recorded columns. Prints the rows added per changed file and exits 1 on any other
// difference.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const ref = process.argv[2];
if (!ref) {
    console.error('usage: node tests/contract/only-notifications.mjs <git ref>');
    process.exit(2);
}
const dir = new URL('expected/', import.meta.url);
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const at = file => execFileSync('git', ['-C', root, 'show', `${ref}:tests/contract/expected/${file}`], { encoding: 'utf8', maxBuffer: 1 << 28 });
const COLUMNS = ['Id', 'Kind', 'Name', 'Payload', 'Source'];
const OPEN = '"Notifications":{"added":[';
const problems = [];
let total = 0, changed = 0;

// The end of the JSON value that starts at text[start] ('[' or '{'), strings skipped: the index after its closing bracket.
function valueEnd(text, start) {
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++;
        } else if (c === '[' || c === '{') depth++;
        else if ((c === ']' || c === '}') && --depth === 0) return i + 1;
    }
    return -1;
}

// The line without its Notifications part and the rows of that part, or null when the line has no such part.
function cut(line) {
    const from = line.indexOf(OPEN);
    if (from < 0 || line.indexOf(OPEN, from + 1) >= 0) return null;
    const end = valueEnd(line, from + '"Notifications":'.length);
    if (end < 0) return null;
    const rows = JSON.parse(line.slice(from + OPEN.length - 1, end - 1));
    if (line[from - 1] === ',') return { line: line.slice(0, from - 1) + line.slice(end), rows };
    if (line[end] === ',') return { line: line.slice(0, from) + line.slice(end + 1), rows };
    return { line: line.slice(0, from) + line.slice(end), rows };
}

const listed = execFileSync('git', ['-C', root, 'ls-tree', '--name-only', `${ref}:tests/contract/expected/`], { encoding: 'utf8' })
    .split('\n').filter(Boolean).sort();
const files = readdirSync(dir).sort();
if (files.join('\n') !== listed.join('\n')) problems.push(`the files differ: ${JSON.stringify({ was: listed, now: files })}`);

for (const file of files.filter(f => listed.includes(f))) {
    const now = readFileSync(new URL(file, dir), 'utf8').split('\n'), was = at(file).split('\n');
    if (now.length !== was.length) {
        problems.push(`${file}: ${was.length} lines before, ${now.length} now`);
        continue;
    }
    let rows = 0;
    now.forEach((line, i) => {
        if (line === was[i]) return;
        const part = cut(line);
        if (part === null || part.line !== was[i]) return problems.push(`${file}:${i + 1}: differs beyond one Notifications part`);
        for (const row of part.rows)
            if (Object.keys(row).join() !== COLUMNS.join()) problems.push(`${file}:${i + 1}: a row with the columns ${Object.keys(row)}`);
        rows += part.rows.length;
    });
    if (rows === 0) continue;
    console.log(`${file}: ${rows} Notifications rows added, no other byte changed`);
    total += rows;
    changed++;
}
for (const p of problems) console.error(`FAIL ${p}`);
if (problems.length) process.exit(1);
console.log(`only-notifications: ${total} rows added in ${changed} of ${files.length} files compared with ${ref}; no other change`);
