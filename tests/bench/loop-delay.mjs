// Loaded into the Node server by loop-node.sh: the event loop delay of `serve` or, in front, `start`
// (perf_hooks.monitorEventLoopDelay, 10 ms resolution), written every 250 ms to $BENCH_LOOP_DIR/loop.json as {p50, p99, max, count} in ms, counted since
// the start or since notify.mjs, dashboard.mjs or reports.mjs last created $BENCH_LOOP_DIR/reset (taken away here). The
// name has no NODE_ prefix, which the app removes from Node's environment. Other runs of node (migrate) measure nothing.
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const dir = process.env.BENCH_LOOP_DIR;
if (dir && ['serve', 'start'].some(mode => process.argv.includes(mode))) {
    mkdirSync(dir, { recursive: true });
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    const ms = ns => Math.round(ns / 1e4) / 100;
    setInterval(() => {
        if (existsSync(join(dir, 'reset'))) {
            rmSync(join(dir, 'reset'), { force: true });
            h.reset();
        }
        // renamed, so that a reader never finds the file half written
        writeFileSync(join(dir, 'loop.tmp'), JSON.stringify({ p50: ms(h.percentile(50)), p99: ms(h.percentile(99)), max: ms(h.max), count: h.count }));
        renameSync(join(dir, 'loop.tmp'), join(dir, 'loop.json'));
    }, 250).unref();
}
