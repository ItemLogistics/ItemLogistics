// The inbox (docs/offline-updates.md, section 4.3): /var/lib/itemlogistics-update/inbox, the one folder there that
// belongs to the service user. The updater never lists it, never deletes in it recursively and never follows a link in
// it: it knows the one name `request` and the two files of the id in it, and reads each of them once from an open file.
// The request is removed before anything is decided about it, so whatever it holds, the unit that starts the updater
// for it does not start it again.
import { randomBytes } from 'node:crypto';
import { rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { checkFolder } from './cert-store.ts';
import { errno, lstatOrNull, syncDir } from './files.ts';
import type { Layout } from './paths.ts';
import { openRegular, UpdateRefused, type FileRule } from './verify.ts';
import { MAX_REQUEST } from './web-files.ts';

/** The one name a request has. */
export const REQUEST = 'request';

export interface Inbox {
    readonly dir: string;
    /** What a file in it must be: it belongs to the owner of the folder, the service user, and has one name. */
    readonly rule: FileRule;
}

/** The inbox, checked: a real folder of the service user in one that only root can change. */
export async function openInbox(l: Layout): Promise<Inbox> {
    await checkFolder(l.updateDir, { parent: true });
    const stat = await lstatOrNull(l.inbox);
    if (!stat?.isDirectory()) throw new Error(`${l.inbox} is ${stat ? 'not a folder' : 'missing'}`);
    // In a test root there is only one user.
    if (stat.uid === l.rootUid && l.root === '/') throw new Error(`${l.inbox} belongs to root, not to the service user`);
    return { dir: l.inbox, rule: { owner: stat.uid, links: 1 } };
}

/**
 * Takes a name out of the inbox, whatever it stands for: a folder is put aside under a name nobody looks for (the app
 * deletes it), everything else is unlinked, a link itself and never what it points at.
 */
export async function removeFrom(inbox: Inbox, name: string): Promise<void> {
    const path = join(inbox.dir, name);
    try {
        await unlink(path);
    } catch (error) {
        if (errno(error) === 'ENOENT') return;
        if (errno(error) !== 'EISDIR' && errno(error) !== 'EPERM') throw error;
        await rename(path, join(inbox.dir, `.gone-${randomBytes(16).toString('hex')}`)).catch((e: unknown) => {
            if (errno(e) !== 'ENOENT') throw e;
        });
    }
    // Only for a power cut: the name is gone now either way.
    await syncDir(inbox.dir).catch(() => {});
}

export interface Taken {
    readonly inbox: Inbox;
    /** The bytes of the request as text, or null with why. */
    readonly text: string | null;
    readonly why: string | null;
    /** Why the request could not be removed; null when it is gone. */
    readonly stuck: string | null;
}

async function readRequest(inbox: Inbox): Promise<string> {
    const path = join(inbox.dir, REQUEST);
    const { handle, size } = await openRegular(path, MAX_REQUEST, 0, inbox.rule);
    try {
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buffer, 0, size, 0);
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead));
    } catch (error) {
        throw error instanceof TypeError ? new UpdateRefused(0, `${path} is not UTF-8`, { code: 'request' }) : error;
    } finally {
        await handle.close();
    }
}

/** Reads the request and removes it, also one that cannot be read. Null when there is none. */
export async function takeRequest(l: Layout): Promise<Taken | null> {
    const inbox = await openInbox(l);
    if ((await lstatOrNull(join(inbox.dir, REQUEST))) === null) return null;
    const message = (error: Error) => ({ error: error.message });
    const read = await readRequest(inbox).catch(message);
    const gone = await removeFrom(inbox, REQUEST).catch(message);
    return {
        inbox, stuck: gone?.error ?? null,
        ...(typeof read === 'string' ? { text: read, why: null } : { text: null, why: read.error }),
    };
}
