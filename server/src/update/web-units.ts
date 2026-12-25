// The two units of an update from the browser (docs/offline-updates.md, section 4.1): itemlogistics-update.path watches
// the inbox and starts itemlogistics-update.service, `update.mjs run`. They follow the updater link, not current, because
// they run its program: a switch of that link puts them in place or takes them away (finish in steps.ts), and every start
// of the app repairs them (resumeCommand in locked.ts), which is also how a server updated by an older updater gets them.
// They are not among the units of a release (putUnits), of a backup set or of what a package must have: older updaters
// know none of the two.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { lstatOrNull, syncDir } from './files.ts';
import { printable, type Log } from './log.ts';
import { SERVICE, WEB_PATH_UNIT, WEB_UNIT, type Layout } from './paths.ts';
import { differs, linkedVersion, put } from './release.ts';
import { daemonReload, type Systemctl } from './service.ts';

/**
 * How it stands afterwards. watching: requests are taken. off: switched off by root. waiting: the app does not run, its
 * start brings the watching. absent: that release takes no requests. masked: a link lies at the place of a unit, made by
 * hand. busy: something was to be done, but install.sh or another updater runs. failed: see the log.
 */
export type Watch = 'watching' | 'off' | 'waiting' | 'absent' | 'masked' | 'busy' | 'failed';

/** Whether the units may be changed now; asked only when there is something to do. */
export type MayChange = () => Promise<boolean>;

const UNITS = [WEB_PATH_UNIT, WEB_UNIT];

interface UnitState {
    readonly active: string;
    /** A start or a restart of it is asked for and waits. */
    readonly job: boolean;
    readonly stale: boolean;
}

/** What systemd says about units, in one question; a unit it does not know is inactive. */
export async function unitStates(sc: Systemctl, ...units: string[]): Promise<UnitState[]> {
    const r = await sc('show', '-p', 'Id', '-p', 'ActiveState', '-p', 'Job', '-p', 'NeedDaemonReload', ...units);
    if (r.code !== 0) throw new Error(`systemctl show failed: ${r.stderr.trim()}`);
    const blocks = r.stdout.split(/\n\s*\n/).map((block) => new Map(block.trim().split('\n').map((line) => {
        const at = line.indexOf('=');
        return [line.slice(0, at), line.slice(at + 1)] as const;
    })));
    return units.map((unit) => {
        const found = blocks.find((b) => b.get('Id') === unit);
        return {
            active: found?.get('ActiveState') ?? 'inactive', stale: found?.get('NeedDaemonReload') === 'yes',
            job: !['', '0', undefined].includes(found?.get('Job')),
        };
    });
}

/** Whether the app runs or is about to: the resume runs before the app, whose start then waits in systemd's queue. */
const comes = (app: UnitState): boolean => app.job || ['active', 'activating', 'reloading'].includes(app.active);

/**
 * Puts the units of releases/<version>/system/ in place, or takes them away when that release has none, and sees to it
 * that the inbox is watched while the app runs. Whatever goes wrong is a line in the log: neither an update nor a start
 * of the app may depend on it.
 */
export async function webUnits(l: Layout, sc: Systemctl, version: string, log: Pick<Log, 'info' | 'error'>, may?: MayChange): Promise<Watch> {
    try {
        return await place(l, sc, version, log, may ?? (async () => true));
    } catch (error) {
        log.error(`the units for requests from the browser: ${printable((error as Error).message)}`);
        return 'failed';
    }
}

async function place(l: Layout, sc: Systemctl, version: string, log: Pick<Log, 'info' | 'error'>, may: MayChange): Promise<Watch> {
    const system = join(l.release(version), 'system');
    const from = await Promise.all(UNITS.map((name) => lstatOrNull(join(system, name))));
    const there = await Promise.all(UNITS.map((name) => lstatOrNull(join(l.units, name))));
    // `put` would rename the file over a link, and so undo a mask in silence.
    const links = UNITS.filter((_, i) => there[i]?.isSymbolicLink());
    for (const name of links) log.info(`${join(l.units, name)} is a link; it is left as it is, and no request from the browser is taken`);
    const own = UNITS.filter((name) => !links.includes(name));

    if (from.some((stat) => stat === null)) {
        const old = own.filter((name) => there[UNITS.indexOf(name)]);
        if (old.length === 0) return 'absent';
        if (!await may()) return 'busy';
        // First the stop: a unit whose file is gone stays active.
        const r = await sc('stop', WEB_PATH_UNIT);
        if (r.code !== 0) throw new Error(`systemctl stop ${WEB_PATH_UNIT} failed: ${r.stderr.trim()}`);
        for (const name of old) await rm(join(l.units, name), { force: true });
        await syncDir(l.units);
        await daemonReload(sc);
        log.info(`${version} takes no requests from the browser: ${old.join(' and ')} removed`);
        return 'absent';
    }

    const other = await Promise.all(own.map((name) => differs(join(system, name), join(l.units, name))));
    const changed = other.includes(true);
    if (changed && !await may()) return 'busy';
    if (changed) for (const name of own) await put(join(system, name), join(l.units, name), 0o644);
    const [app, path, service] = await unitStates(sc, `${SERVICE}.service`, ...UNITS) as [UnitState, UnitState, UnitState];
    if (changed || path.stale || service.stale) {
        if (!changed && !await may()) return 'busy';
        await daemonReload(sc);
        if (changed) log.info(`the units for requests from the browser are now those of ${version}`);
    }
    if (links.length > 0) return 'masked';
    if (await lstatOrNull(l.webOffFile)) return 'off';
    // Wants= of the app asks for it with every start of the app: then its start waits behind that of the app already.
    if (path.active === 'active' || path.job) return 'watching';
    if (!comes(app)) return 'waiting';
    if (!await may()) return 'busy';
    // Not waited for: it comes after the app, whose start may itself wait for this program.
    const r = await sc('start', '--no-block', WEB_PATH_UNIT);
    if (r.code !== 0) throw new Error(`systemctl start ${WEB_PATH_UNIT} failed: ${r.stderr.trim()}`);
    return 'watching';
}

/** webUnits for the release whose updater is in use. */
export async function repairWebUnits(l: Layout, sc: Systemctl, log: Pick<Log, 'info' | 'error'>, may?: MayChange): Promise<Watch> {
    const version = await linkedVersion(l, 'updater').catch((error: Error) => {
        log.error(printable(error.message));
        return null;
    });
    return version === null ? 'failed' : await webUnits(l, sc, version, log, may);
}
