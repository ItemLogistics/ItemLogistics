// node copy.ts <docs folder> <target folder>: copies exactly the user guide's listed files (files.ts) under their docs
// paths into a new folder, for the package's node/guide/ (#65 step 8f, .forgejo/scripts/node-folder.sh, and
// test/bundle.smoke.ts). Runs with the pinned Node, types stripped, no build step and no dependency. It refuses a link
// (also a linked folder on the way), a dotfile, a missing source or one that is not a regular file, and a target that
// exists, and exits 1, which stops the build.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GUIDE_FILES, readListed, type GuideFile } from './files.ts';

/** Copies the files of list from docs to target (a new folder); throws on the first one it refuses. Returns the bytes. */
export async function copyGuide(docs: string, target: string, list: readonly GuideFile[] = GUIDE_FILES): Promise<number> {
    await mkdir(target);
    let bytes = 0;
    for (const { source } of list) {
        let content: Buffer;
        try {
            content = await readListed(docs, source);
        } catch (error) {
            throw new Error(`the user guide's ${source} cannot be copied: ${(error as Error).message}`);
        }
        const to = join(target, ...source.split('/'));
        await mkdir(dirname(to), { recursive: true });
        await writeFile(to, content, { flag: 'wx', mode: 0o644 });
        bytes += content.byteLength;
    }
    return bytes;
}

if (import.meta.main) {
    const [docs, target] = process.argv.slice(2);
    if (docs === undefined || target === undefined || process.argv.length !== 4) {
        console.error('use: node copy.ts <docs folder> <target folder>');
        process.exit(2);
    }
    try {
        const bytes = await copyGuide(docs, target);
        console.log(`user guide: ${GUIDE_FILES.length} files, ${bytes} bytes in ${target}`);
    } catch (error) {
        console.error((error as Error).message);
        process.exit(1);
    }
}
