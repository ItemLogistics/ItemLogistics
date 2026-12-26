// The two files of an update from the browser as they come (#103): the signature file, checked before a byte of the package is sent,
// and the package, hashed while it is written. Root checks both again (update/web-run.ts); what is refused here only spares the
// Admin the way to root. A file that is refused does not stay.
import { createHash } from 'node:crypto';
import { renameSync } from 'node:fs';
import { isFull, type SpaceProbe } from '../../db/backup.ts';
import { receive, roomIn, type Received } from '../../restore/transfer.ts';
import type { TrustedKey } from '../../update/keys.ts';
import { compareVersions, isVersion, type Manifest } from '../../update/rules.ts';
import { checkSigned, checkVersions, UpdateRefused } from '../../update/verify.ts';
import type { Translate } from '../texts/catalog.ts';
import type { Upload, Uploads } from './state.ts';

/** An answer that is an error: its status and its sentence. */
export interface No {
    readonly status: 400 | 413 | 507;
    readonly text: string;
}
const no = (status: No['status'], text: string): No => ({ status, text });

/** The sentence that there is not enough room for so many bytes more. */
function noRoom(t: Translate, uploads: Uploads, bytes: number, statfs?: SpaceProbe): No {
    const { free, need } = roomIn(uploads.l.inbox, bytes, statfs);
    return no(507, t('There is not enough room on the server: {0} MB are free, {1} MB are needed.', free, need));
}

/** What the signature file says, once it was checked as root checks it; else why it is refused. */
function read(t: Translate, bytes: Uint8Array, version: string, keys: readonly TrustedKey[]): Manifest | No {
    let manifest: Manifest | null = null;
    try {
        manifest = checkSigned(new TextDecoder('utf-8', { fatal: true }).decode(bytes), keys).manifest;
        checkVersions(manifest, version);
        return manifest;
    } catch (error) {
        if (!(error instanceof UpdateRefused || error instanceof TypeError)) throw error;
        if (error instanceof UpdateRefused && error.step === 2)
            return no(400, t('The signature does not fit. The file was changed or does not come from the publisher.'));
        if (manifest === null) return no(400, t('This is not a signature file of an ItemLogistics release (.sig.json).'));
        const newer = isVersion(version) && compareVersions(manifest.version, version) > 0;
        return no(400, newer
            ? t('Version {0} can only be installed over version {1} or newer. Install that one first.', manifest.version, manifest.minFromVersion)
            : t('Version {0} is not newer than the installed one, {1}.', manifest.version, version));
    }
}

export interface SignatureOptions {
    readonly version: string;
    readonly keys: readonly TrustedKey[];
    readonly by: string | null;
    readonly statfs?: SpaceProbe | undefined;
}

/** Begins an upload with its signature file. Nothing is awaited in here: what allowed it a moment ago still counts. */
export function takeSignature(t: Translate, uploads: Uploads, bytes: Uint8Array, { version, keys, by, statfs }: SignatureOptions): Upload | No {
    const manifest = read(t, bytes, version, keys);
    if ('status' in manifest) return manifest;
    // Twice: root copies the package before it unpacks it. The files of the upload before make room
    const need = Math.max(0, 2 * manifest.file.size - uploads.bytes);
    if (!roomIn(uploads.l.inbox, need, statfs).enough) return noRoom(t, uploads, need, statfs);
    try {
        return uploads.accept(manifest, bytes, by);
    } catch (error) {
        if (isFull(error)) return noRoom(t, uploads, need, statfs);
        throw error;
    }
}

/** The body of a request, and its length when the request said it. */
export interface Package {
    readonly body: ReadableStream<Uint8Array> | null;
    readonly length: number | null;
    readonly statfs?: SpaceProbe | undefined;
}

/**
 * Takes the package of the upload; null when it is there and the right one. Until then the upload is "uploading", and after a failure
 * it is again what it was: the signature stays, and a package that was there already too. said: how the transfer ended.
 */
export async function takePackage(t: Translate, uploads: Uploads, upload: Upload & { readonly manifest: Manifest },
    { body, length, statfs }: Package, said: (result: Received | 'other') => void): Promise<No | null> {
    const { size, sha256 } = upload.manifest.file, part = uploads.part(upload);
    const other = (status: 400 | 413): No => no(status, t('The package does not belong to this signature file.'));
    if (length !== null && length !== size) return other(400);
    const failure = (result: Received): No => {
        switch (result) {
            case 'cut': return no(400, t('The upload was not complete. Nothing was changed.'));
            case 'large': return other(413);
            case 'full': return noRoom(t, uploads, size, statfs);
            case 'empty': case 'received': return other(400);
        }
    };
    const before = upload.phase === 'checked' ? 'checked' : 'accepted';
    let whole = false;
    uploads.move('uploading');
    try {
        uploads.unlink(part);
        const hash = createHash('sha256');
        const result = await receive(body, part, size, length, { onPiece: (piece) => void hash.update(piece), sync: true });
        const right = result === 'received' && hash.digest('hex') === sha256;
        said(result === 'received' && !right ? 'other' : result);
        if (!right) return failure(result);
        renameSync(part, uploads.package(upload));
        whole = true;
        return null;
    } finally {
        uploads.move(whole ? 'checked' : before);
        if (!whole) uploads.unlink(part);
    }
}
