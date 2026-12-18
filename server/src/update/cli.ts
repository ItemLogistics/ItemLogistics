// The commands of itemlogistics-update (docs/offline-updates.md, section 4.2). This release has `verify` and `keys`;
// apply, status, rollback and the root unit's run and resume come with phase P3, the certificate tool with PH1.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrustedKey } from './keys.ts';
import { checkPackage, checkSigned, checkVersions, readSignedFile, UpdateRefused } from './verify.ts';

export const USAGE = `usage: itemlogistics-update verify <package.tar.gz> [<package.tar.gz.sig.json>]
       itemlogistics-update keys
  verify  checks the signature, the version order and the package's size and sha256; changes nothing
  keys    lists the signing keys this updater trusts`;

export interface Io {
    out(line: string): void;
    err(line: string): void;
}

export interface Context {
    readonly keys: readonly TrustedKey[];
    /** "/" on a server; another folder only in a test build (IL_ROOT). */
    readonly root: string;
    readonly io: Io;
}

const LATER: Record<string, string> = {
    apply: 'installing an update', status: 'the update status', rollback: 'rollback', run: 'the update unit',
    resume: 'the resume unit', selftest: 'the self test',
};

// Control characters (C0 but tab, DEL, C1), the Arabic letter mark, zero-width characters, the left-to-right and
// right-to-left marks, line and paragraph separators, bidirectional embeddings, overrides and isolates, the word
// joiner and the byte order mark.
const HIDDEN = '\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u2028\\u2029\\u202a-\\u202e\\u2060\\u2066-\\u2069\\ufeff';
const UNSAFE = new RegExp(`[\\u0000-\\u0008\\u000a-\\u001f${HIDDEN}]`, 'g');
const UNSAFE_BUT_NEWLINE = new RegExp(`[\\u0000-\\u0008\\u000b-\\u001f${HIDDEN}]`, 'g');

/**
 * The text as \uXXXX escapes where it could steer the terminal, hide or reorder characters, or start a line of its
 * own. Only the signed notes keep their newlines (newlines: true); every other text, an error message for example,
 * may carry words from an unsigned file and must stay on its one line.
 */
export const printable = (value: string, { newlines = false } = {}): string =>
    value.replace(newlines ? UNSAFE_BUT_NEWLINE : UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** The installed version, from <root>/opt/itemlogistics/current/VERSION; null when nothing is installed there. */
export async function installedVersion(root: string): Promise<string | null> {
    try {
        return (await readFile(join(root, 'opt/itemlogistics/current/VERSION'), 'utf8')).trim();
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new UpdateRefused(4, `cannot read the installed version (${(error as NodeJS.ErrnoException).code})`);
    }
}

async function verify(args: readonly string[], context: Context): Promise<number> {
    const { io, keys } = context;
    if (args.length < 1 || args.length > 2 || args.some((a) => a.startsWith('-'))) {
        io.err(USAGE);
        return 2;
    }
    const [tarball, sigPath = `${args[0]}.sig.json`] = args as [string, string?];
    const { manifest, key } = checkSigned(await readSignedFile(sigPath), keys);
    const installed = await installedVersion(context.root);
    if (installed !== null) checkVersions(manifest, installed);
    await checkPackage(tarball, manifest);

    io.out(`verified: ${manifest.product} ${manifest.version} (commit ${manifest.commit})`);
    io.out(`  signed with ${key.keyId} (${key.slot} key, fingerprint ${key.fingerprint})`);
    io.out(`  package ${printable(tarball)}: ${manifest.file.size} bytes, sha256 ${manifest.file.sha256}`);
    io.out(installed === null
        ? '  no installed release found here, so the version order was not checked'
        : `  installed ${installed}: the update is newer and needs at least ${manifest.minFromVersion}`);
    for (const lang of ['en', 'de'] as const) {
        if (manifest.notes[lang]) io.out(`  notes (${lang}): ${printable(manifest.notes[lang], { newlines: true })}`);
    }
    return 0;
}

function listKeys(context: Context): number {
    for (const { keyId, slot, fingerprint } of context.keys) context.io.out(JSON.stringify({ keyId, slot, fingerprint }));
    if (context.keys.length === 0) context.io.err('this updater trusts no signing key');
    return 0;
}

/** Runs one command; the exit code: 0 done, 1 refused or failed, 2 wrong use. */
export async function run(argv: readonly string[], context: Context): Promise<number> {
    const [command = '', ...args] = argv;
    const { io } = context;
    if (context.keys.some((k) => k.slot === 'test')) io.err('itemlogistics-update: THIS IS A TEST BUILD: it trusts test keys');
    try {
        if (command === 'verify') return await verify(args, context);
        if (command === 'keys' && args.length === 0) return listKeys(context);
        if (command === 'cert') {
            io.err('itemlogistics-cert: this release has no certificate tool yet; a later version brings it.');
            return 1;
        }
        if (command in LATER) {
            io.err(`itemlogistics-update: ${LATER[command]} comes with a later version; this release can verify only.`);
            io.err('  Until then install a newer package with its app/system/install.sh.');
            return 1;
        }
        io.err(USAGE);
        return 2;
    } catch (error) {
        if (!(error instanceof UpdateRefused)) throw error;
        io.err(`itemlogistics-update: refused (check ${error.step} of 5): ${printable(error.message)}`);
        return 1;
    }
}
