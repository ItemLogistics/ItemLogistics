// The restore command (src/restore/command.ts) as the tests start it, with stops at known points:
//   RESTORE_STOP=<point>   says so in a line and waits there, until the file RESTORE_GO is there (without it: for ever)
//   RESTORE_FULL=<point>   the disk is full from there on
//   RESTORE_LEFT=<point>   the server is gone from there on: stdin ends, which is seen once the next step is under way
//   RESTORE_SEEN=<file>    writes each point it comes to into that file, also when nobody reads its output any more
//   RESTORE_RATE=<pages>   the copy in steps of that many pages, so that a third and two thirds of it are points
import { appendFileSync, existsSync } from 'node:fs';
import { log } from '../src/log.ts';
import { restoreCommand } from '../src/restore/command.ts';

const { RESTORE_STOP: stop, RESTORE_FULL: full, RESTORE_LEFT: left, RESTORE_GO: go, RESTORE_RATE: rate, RESTORE_SEEN: seen } = process.env;
const nobody = new Int32Array(new SharedArrayBuffer(4));

process.exit(await restoreCommand(process.argv.slice(3), {
    ...(rate === undefined ? {} : { rate: Number(rate) }),
    at: (point) => {
        if (seen !== undefined) appendFileSync(seen, `${point}\n`);
        if (point === full) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
        if (point === left) process.stdin.destroy();
        if (point !== stop) return;
        log('info', 'stopped for the test', { event: 'at', point });
        while (go === undefined || !existsSync(go)) Atomics.wait(nobody, 0, 0, 5);
    },
}));
