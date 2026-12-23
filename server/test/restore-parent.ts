// A server that restores a backup, as a process of its own, for the tests that kill it or give it a full disk:
//   node restore-parent.ts <live> <upload> [<size in KB> mount|fill]
// With a size, <live>'s folder is on a small disk with that much for its files: mount makes one in memory (inside `unshare`), fill
// takes the rest of the one it is on. The RESTORE_ variables of restore-child.ts reach the child.
// It prints the pid of each child as it starts, the answer, and what is there afterwards.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { log } from '../src/log.ts';
import { runner } from '../src/restore/children.ts';
import { restoreInto } from '../src/restore/run.ts';
import { fileHash } from './db-helpers.ts';
import { intact, testSpawn, value } from './restore-helpers.ts';

const [live, upload, size, how] = process.argv.slice(2) as [string, string, string | undefined, string | undefined];
const folder = dirname(live);
if (size !== undefined && how === 'fill') {
    const used = readdirSync(folder).reduce((sum, name) => sum + statSync(join(folder, name)).size, 0);
    const { bavail, bsize } = statfsSync(folder);
    writeFileSync(join(folder, 'filler'), Buffer.alloc(bavail * bsize + used - Number(size) * 1024));
} else if (size !== undefined) {
    const aside = mkdtempSync(join(tmpdir(), 'il-aside-'));
    try {
        cpSync(folder, aside, { recursive: true });
        execFileSync('mount', ['-t', 'tmpfs', '-o', `size=${size}k`, 'tmpfs', folder]);
        cpSync(aside, folder, { recursive: true });
    } finally {
        rmSync(aside, { recursive: true });
    }
}
// The room looks larger than it is: the disk gets full on the way
const statfs = size === undefined ? {} : { statfs: () => ({ bavail: 1e9, bsize: 4096 }) };
const outcome = await restoreInto(live, upload, { log, run: runner(log, testSpawn({
    ...(process.env['RESTORE_STOP'] === undefined ? {} : { env: {} }),
    started: (command, child) => log('info', 'started', { event: 'child', command, pid: child.pid! }),
})), ...statfs });
intact(live);
const bak = `${live}.bak`;
log('info', 'ended', {
    event: 'outcome', code: outcome?.code ?? 'restored', names: String(value(live, 'SELECT group_concat(Name) FROM InventoryItems')),
    files: readdirSync(folder).filter((n) => n.includes('.bak')).join(), bak: existsSync(bak) ? fileHash(bak) : '',
    wal: existsSync(`${live}-wal`) ? statSync(`${live}-wal`).size : 0,
});
