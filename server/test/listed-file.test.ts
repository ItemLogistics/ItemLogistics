// Reading a file of a fixed list (lib/listed-file.ts), as the page of the Public API does at the start: the bytes of a plain
// file, and a refusal of a link, a linked folder on the way, a missing file, a folder in its place and a name that is no plain one.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readListed } from '../src/lib/listed-file.ts';

test('a listed file is read, below a folder too; what is no plain file on a plain way is refused', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'listed-file-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const folder = join(dir, 'files');
    mkdirSync(join(folder, 'sub/below'), { recursive: true });
    writeFileSync(join(dir, 'secret.txt'), 'not one of them');
    writeFileSync(join(folder, 'a.css'), 'a');
    writeFileSync(join(folder, 'sub/b.css'), 'b');
    symlinkSync(join(dir, 'secret.txt'), join(folder, 'link.css'));
    symlinkSync(join(folder, 'sub'), join(folder, 'linked'));
    symlinkSync(folder, join(dir, 'whole'));
    assert.equal((await readListed(folder, 'a.css')).toString(), 'a');
    assert.equal((await readListed(folder, 'sub/b.css')).toString(), 'b');
    for (const [from, name, reason] of [
        [folder, 'link.css', /link\.css/], [folder, 'linked/b.css', /linked is not a folder/], [join(dir, 'whole'), 'a.css', /whole is not a folder/],
        [folder, 'nope.css', /nope\.css is missing/], [folder, 'nope/b.css', /nope is missing/], [join(dir, 'nothing'), 'a.css', /nothing is missing/],
        [folder, 'sub/below', /below/], [folder, 'a.css/x', /a\.css is not a folder/],
        [folder, '.hidden', /not a plain name/], [folder, '../secret.txt', /not a plain name/], [folder, 'sub//b.css', /not a plain name/], [folder, '', /not a plain name/],
    ] as const) await assert.rejects(readListed(from, name), reason, name);
});
