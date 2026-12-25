// `itemlogistics-update web off|on` (docs/updating.md, "From the browser"): root's switch for requests from the browser.
// off writes web-off, which the app can see (root 0644), and stops the unit that watches the inbox. The file lasts over
// restarts and updates; nothing but `web on` removes it. A run that has begun goes on. off waits for nobody and stops the
// unit also when the file cannot be written. on refuses while another updater or install.sh runs. It also forgets what
// holds up the next request: the pause, also in the answer the app reads (web-files.ts), and the versions that did not
// succeed here (web-state.ts and failed.ts). Without the last file a version that was rolled back would stay refused in
// the browser whatever root switches.
import { rm } from 'node:fs/promises';
import { lstatOrNull, syncDir, writeAtomic } from './files.ts';
import type { Context } from './locked.ts';
import { nobodyChanges, takeLock } from './lock.ts';
import { Log, printable } from './log.ts';
import { layout, WEB_PATH_UNIT, type Layout } from './paths.ts';
import { systemctl, type Systemctl } from './service.ts';
import { clearNext } from './web-files.ts';
import { repairWebUnits, unitStates, type Watch } from './web-units.ts';
import { pausedUntil, readWebState } from './web-state.ts';

const ON: Record<Watch, string> = {
    watching: 'requests from the browser are taken',
    waiting: 'requests from the browser are taken once the app runs (sudo systemctl start itemlogistics)',
    absent: 'the installed updater takes no requests from the browser',
    masked: 'requests from the browser are still not taken: remove the link by hand, then sudo systemctl daemon-reload',
    off: 'requests from the browser are still switched off',
    busy: 'install.sh or another updater runs; wait until it is done, then try again',
    failed: 'requests from the browser may not be taken (see above)',
};

export async function webSwitch(context: Context, to: 'off' | 'on'): Promise<number> {
    const l = layout(context.root);
    const sc = context.systemctl ?? systemctl(l);
    const log = new Log(context.io);
    try {
        if (to === 'off') {
            // The file first: from here on a run refuses, whatever becomes of the unit. A disk that is full must not keep
            // the watching from ending.
            const kept = await lstatOrNull(l.webOffFile) !== null || await writeAtomic(l.webOffFile, 'switched off at the server; on again: sudo itemlogistics-update web on\n', 0o644)
                .then(() => true, (error: Error) => {
                    log.error(`${l.webOffFile} could not be written: ${printable(error.message)}`);
                    return false;
                });
            const r = await sc('stop', WEB_PATH_UNIT);
            // Without the unit nothing watches the inbox.
            if (r.code !== 0 && (await unitStates(sc, WEB_PATH_UNIT))[0]!.active !== 'inactive') {
                log.error(`requests from the browser are ${kept ? 'refused from now on, but' : 'still taken:'} ${WEB_PATH_UNIT} could not be stopped: `
                    + printable(r.stderr.trim()));
                return 1;
            }
            if (!kept) {
                log.error('requests from the browser are switched off only until the app starts again; run web off once more when the file can be written');
                return 1;
            }
            log.info('requests from the browser are switched off, also after a restart and an update; a run that has begun goes on');
            return 0;
        }
        const lock = await takeLock(l, 'web on', (line) => log.info(line));
        try {
            for (const file of [l.webStateFile, l.failedFile]) await rm(file, { force: true });
            await syncDir(l.state);
            // No reason to stay switched off: what root counts is forgotten, only the app waits for the time it has read
            await clearNext(l.webFile).catch((error: Error) =>
                log.error(`${l.webFile} could not be written, so the app may still name the end of the pause: ${printable(error.message)}`));
            await rm(l.webOffFile, { force: true });
            await syncDir(l.updateDir);
        } finally {
            await lock.release();
        }
        // Without the lock: a request that waits there starts a run at once, which needs it.
        const watch = await repairWebUnits(l, sc, log, () => nobodyChanges(l));
        const good = watch === 'watching' || watch === 'waiting';
        (good ? log.info : log.error).call(log, ON[watch]);
        return good ? 0 : 1;
    } catch (error) {
        log.error(`web ${to}: ${printable((error as Error).message)}`);
        return 1;
    }
}

/** The line of `status` about requests from the browser. */
export async function webLine(l: Layout, sc: Systemctl | undefined, now: Date): Promise<string> {
    if (await lstatOrNull(l.webOffFile)) return 'requests are switched off (on again: sudo itemlogistics-update web on)';
    const state = sc ? await unitStates(sc, WEB_PATH_UNIT).then(([unit]) => unit!.active, () => 'unknown') : 'unknown';
    const taken = state === 'active' ? 'requests are taken' : `requests are not taken: ${WEB_PATH_UNIT} is ${state}`;
    const known = await readWebState(l).catch((error: Error) => error);
    if (known instanceof Error) return `${taken}; ${printable(known.message)}`;
    const until = pausedUntil(known, now);
    return `${taken}${until ? `, the next one from ${until} on` : ''}${known.blocked.length > 0
        ? `; only at the terminal or after web on, as they did not succeed: ${known.blocked.join(', ')}` : ''}`;
}
