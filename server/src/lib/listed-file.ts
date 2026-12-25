// Reads a file from a fixed list, for what the server loads once at its start: the name comes from the program, never from
// a request, and nothing on the way to the file may be a link.
import { join } from 'node:path';
import { lstatOrNull, openForReading } from '../update/files.ts';

/**
 * The bytes of folder/source: the folder and every folder below it on the way checked with lstat (no link), the file
 * opened without following a link. Throws with the reason.
 */
export async function readListed(folder: string, source: string): Promise<Buffer> {
    const parts = source.split('/');
    if (parts.some((p) => p === '' || p.startsWith('.'))) throw new Error('not a plain name');
    for (let i = 0; i < parts.length; i++) {
        const path = join(folder, ...parts.slice(0, i));
        const stat = await lstatOrNull(path);
        if (stat === null) throw new Error(`${path} is missing`);
        if (!stat.isDirectory()) throw new Error(`${path} is not a folder`);
    }
    const path = join(folder, ...parts);
    if ((await lstatOrNull(path)) === null) throw new Error(`${path} is missing`);
    const { handle } = await openForReading(path);
    try {
        return await handle.readFile();
    } finally {
        await handle.close();
    }
}
