// The app's unit through systemctl, by its absolute path and with a fixed environment, and its health
// (docs/offline-updates.md, section 4.4, steps 3 and 6): `systemctl start` returns once the app reported READY;
// then /health?node=1 must answer Healthy on the app's port within the unit's TimeoutStartSec, the unit must not be
// failed, and the main process must run the program of the release that was switched to.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { request } from 'node:http';
import { readlink, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { SERVICE, SERVICE_USER, type Layout } from './paths.ts';

export interface Result {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
}

export type Systemctl = (...args: string[]) => Promise<Result>;

/**
 * Runs a program in a process group and session of its own (detached), with only the environment given, and collects
 * its output (up to 1 MB each); input, when given, is its stdin. A Ctrl-C or a closed SSH session signals the terminal's whole foreground group; a
 * `systemctl start` or a self test ended that way would turn a good update into a rollback, while the updater itself
 * ignores those signals once the app is stopped (main.ts). The code is 127 when it could not start, 128 + the signal's
 * number when a signal ended it (timeoutMs: SIGKILL).
 */
export function runApart(file: string, args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs?: number, input?: string): Promise<Result> {
    return new Promise((resolve) => {
        const child = spawn(file, args, { env, detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
        if (input !== undefined) {
            child.stdin?.on('error', () => {});
            child.stdin?.end(input);
        }
        const out = { stdout: '', stderr: '' };
        for (const name of ['stdout', 'stderr'] as const) {
            child[name]!.setEncoding('utf8');
            child[name]!.on('data', (chunk: string) => {
                if (out[name].length < 1024 * 1024) out[name] += chunk;
            });
        }
        const timer = timeoutMs ? setTimeout(() => child.kill('SIGKILL'), timeoutMs) : undefined;
        let settled = false;
        const settle = (result: Result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(result);
        };
        child.on('error', (error) => {
            if (child.pid === undefined) settle({ code: 127, stdout: '', stderr: error.message });
        });
        child.on('close', (code, signal) => settle({
            code: code ?? 128 + (signal ? constants.signals[signal] : 0),
            stdout: out.stdout, stderr: out.stderr || (signal ? `ended by ${signal}` : ''),
        }));
    });
}

/** Runs <root>/usr/bin/systemctl with only LC_ALL=C in its environment, apart from the terminal (runApart). */
export function systemctl(l: Layout): Systemctl {
    return (...args) => runApart(l.tool('systemctl'), args, { LC_ALL: 'C' });
}

/**
 * The rules of the app's unit (linux/system/itemlogistics.service; service-unit.test.ts compares them), for a program
 * that runs beside the app as its user.
 */
export const APP_RULES: readonly string[] = [
    'NoNewPrivileges=true', 'ProtectSystem=strict', 'ProtectHome=true', 'PrivateTmp=true', 'PrivateDevices=true',
    'ProtectKernelTunables=true', 'ProtectKernelModules=true', 'ProtectKernelLogs=true', 'ProtectControlGroups=true',
    'ProtectClock=true', 'ProtectHostname=true', 'RestrictSUIDSGID=true', 'RestrictRealtime=true', 'RestrictNamespaces=true',
    'LockPersonality=true', 'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK', 'SystemCallArchitectures=native',
];

export interface ServiceRun {
    /**
     * It works on the PostgreSQL that database.env names (#50): systemd reads that file into the program's environment, so the password is
     * in no command line, and the network is open. Then the environment cannot be empty, and the data folder cannot be written.
     */
    readonly postgres?: boolean;
    /** After so many seconds systemd ends it. */
    readonly seconds?: number;
    /** Its stdin. */
    readonly input?: string;
}

/**
 * Runs a program as the service user while the app may run, in a unit of its own with the rules of the app's unit, no
 * capability, an empty environment and no IP network, not even this computer's: a drop-in of the app's unit, such as the
 * airgap.conf of install.sh, does not count for this unit. It returns when the whole unit has ended: no process of it is left then. The unit
 * ends 10 s after its time at the latest. systemd-run hands on the program's exit code; it needs the system bus (dbus).
 */
export function runAsService(l: Layout, file: string, args: readonly string[], { postgres = false, seconds = 60, input }: ServiceRun = {}): Promise<Result> {
    const properties = [
        `User=${SERVICE_USER}`, `Group=${SERVICE_USER}`, 'KillMode=control-group', `RuntimeMaxSec=${seconds}`, 'TimeoutStopSec=10',
        ...APP_RULES, ...(postgres ? [] : ['IPAddressDeny=any']), 'CapabilityBoundingSet=',
        // Without a - before the file: were it gone, the program would find no address and take the old inventory.db of the folder
        ...(postgres ? [`EnvironmentFile=${l.databaseFile}`, `UnsetEnvironment=${NODE_SETTINGS}`] : [`ReadWritePaths=${l.data}`]),
    ];
    return runApart(l.tool('systemd-run'), ['--wait', '--pipe', '--collect', '--quiet', ...properties.map((p) => `--property=${p}`),
        '--', ...(postgres ? [] : [l.tool('env'), '-i']), file, ...args], {}, (seconds + 60) * 1000, input);
}

/** What could change how Node runs or whom it trusts, wherever it was set; itemlogistics-server takes the same away. */
const NODE_SETTINGS = 'NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_SYSTEM_CA NODE_DEBUG';

const lastLine = (r: Result): string => (r.stderr || r.stdout).trim().split('\n').at(-1) ?? '';

export async function stopService(sc: Systemctl): Promise<void> {
    const r = await sc('stop', SERVICE);
    if (r.code !== 0) throw new Error(`systemctl stop ${SERVICE} failed: ${lastLine(r)}`);
    if ((await sc('is-active', '--quiet', SERVICE)).code === 0) throw new Error(`${SERVICE} still runs after systemctl stop`);
}

/** Starts the app; the error names systemctl's last words. */
export async function startService(sc: Systemctl): Promise<void> {
    const r = await sc('start', SERVICE);
    if (r.code !== 0) throw new Error(`systemctl start ${SERVICE} failed: ${lastLine(r)}`);
}

/**
 * Why the app is down: its unit failed, or its process ended and systemd waits to start it again (Restart=always;
 * "auto-restart", "auto-restart-queued" since systemd 254). A version that crashes on start loops like that without
 * ever reaching "failed", and `systemctl start` would wait the whole TimeoutStartSec. Null while neither is the case.
 */
export async function crashed(sc: Systemctl): Promise<string | null> {
    if ((await sc('is-failed', '--quiet', SERVICE)).code === 0) return `${SERVICE}.service failed`;
    if ((await show(sc, 'SubState')).startsWith('auto-restart')) {
        return `${SERVICE}.service ended and systemd restarts it again and again (it crashes while starting)`;
    }
    return null;
}

/**
 * startService, and while it waits, a look every intervalMs whether the app crashes (crashed()). Null once started,
 * else why not; after a crash the start job is left to the `systemctl stop` of the way back, which cancels it.
 */
export function startWatched(sc: Systemctl, intervalMs = 1000): Promise<string | null> {
    let finished = false;
    const start = startService(sc).then(() => null, (error: Error) => error.message).finally(() => {
        finished = true;
    });
    const watch = new Promise<string>((resolve) => {
        let timer: NodeJS.Timeout;
        const tick = async (): Promise<void> => {
            const why = finished ? null : await crashed(sc);
            if (finished) return;
            if (why) resolve(why);
            else timer = setTimeout(tick, intervalMs);
        };
        timer = setTimeout(tick, intervalMs);
        void start.finally(() => clearTimeout(timer));
    });
    return Promise.race([start, watch]);
}

export async function daemonReload(sc: Systemctl): Promise<void> {
    const r = await sc('daemon-reload');
    if (r.code !== 0) throw new Error(`systemctl daemon-reload failed: ${lastLine(r)}`);
}

const show = async (sc: Systemctl, property: string): Promise<string> =>
    (await sc('show', '-p', property, '--value', SERVICE)).stdout.trim();

/** The app unit's ActiveState (active, activating, inactive, failed, ...); empty when systemctl says nothing. */
export const activeState = (sc: Systemctl): Promise<string> => show(sc, 'ActiveState');
/** The ActiveStates in which the app's process may run. */
/** The unit's SubState, such as running, or auto-restart while systemd waits to start a process that ended. */
export const subState = (sc: Systemctl): Promise<string> => show(sc, 'SubState');

export const RUNNING: readonly string[] = ['active', 'activating', 'deactivating', 'reloading', 'refreshing'];

/**
 * A setting of a service in what `systemctl show -p Environment` prints, words with or without quotes around them; of one
 * set twice the last value counts. Null when it is not set.
 */
export function settingIn(environment: string, name: string): string | null {
    const words = [...environment.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
    return words.findLast((word) => word.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
}

/** The port the app answers on: a proxy port set in its environment (a drop-in), else 5050. */
export async function servicePort(sc: Systemctl): Promise<number> {
    const environment = await show(sc, 'Environment');
    const port = Number(settingIn(environment, 'ITEMLOGISTICS_PROXY_PORT') ?? '5050');
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : 5050;
}

const UNITS: Record<string, number> = {
    us: 1e-3, usec: 1e-3, ms: 1, msec: 1, s: 1000, sec: 1000, second: 1000, seconds: 1000, m: 60_000, min: 60_000,
    minute: 60_000, minutes: 60_000, h: 3_600_000, hr: 3_600_000, hour: 3_600_000, hours: 3_600_000, d: 86_400_000,
    day: 86_400_000, days: 86_400_000,
};

/** A systemd time span ("15min", "1h 30min", "90s", "infinity") in milliseconds; null when it is none. */
export function parseTimespan(text: string): number | null {
    const t = text.trim();
    if (t === '' || t === 'infinity') return null;
    let total = 0;
    let rest = t;
    while (rest.length > 0) {
        const m = rest.match(/^(\d+(?:\.\d+)?)\s*([a-z]*)\s*/);
        if (!m || m[0].length === 0) return null;
        const unit = m[2] === '' ? 's' : m[2]!;
        if (!(unit in UNITS)) return null;
        total += Number(m[1]) * UNITS[unit]!;
        rest = rest.slice(m[0].length);
    }
    return Math.round(total);
}

/** How long a start may take: the unit's TimeoutStartSec, else 15 minutes (the shipped unit's value). */
export async function startTimeout(sc: Systemctl): Promise<number> {
    return parseTimespan(await show(sc, 'TimeoutStartUSec')) ?? 15 * 60_000;
}

/** How long one question to the app (its health, the certificate it serves) may take. */
export const ASK_MS = 5000;

/** GET http://127.0.0.1:<port>/health?node=1; the body, or null when nothing answers within askMs (0: no limit). */
export function health(port: number, askMs = ASK_MS): Promise<string | null> {
    return new Promise((resolve) => {
        const req = request({ host: '127.0.0.1', port, path: '/health?node=1', timeout: askMs, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
                if (body.length < 4096) body += chunk;
            });
            res.on('end', () => resolve(body.trim()));
            res.on('error', () => resolve(null));
        });
        req.on('timeout', () => req.destroy());
        req.on('error', () => resolve(null));
        req.end();
    });
}

export interface HealthWait {
    readonly port: number;
    readonly timeoutMs: number;
    readonly intervalMs?: number;
    readonly askMs?: number;
}

/** Waits for Healthy; stops early when the unit has failed or crash-loops. The reason when it never comes, else null. */
export async function waitHealthy(sc: Systemctl, { port, timeoutMs, intervalMs = 1000, askMs }: HealthWait): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    let last: string | null = null;
    for (;;) {
        last = await health(port, askMs);
        if (last === 'Healthy') return null;
        const down = await crashed(sc);
        if (down) return down;
        if (Date.now() >= deadline) {
            const said = last === null ? 'no answer' : `the answer ${JSON.stringify(last.slice(0, 80))}`;
            return `/health?node=1 on port ${port} was not Healthy within ${Math.round(timeoutMs / 1000)} s (${said})`;
        }
        await new Promise((r) => setTimeout(r, Math.min(intervalMs, Math.max(0, deadline - Date.now()))));
    }
}

/** Null when the unit's main process runs a program inside release; else why not. */
export async function mainProcessIn(l: Layout, sc: Systemctl, release: string): Promise<string | null> {
    const pid = Number(await show(sc, 'MainPID'));
    if (!Number.isSafeInteger(pid) || pid <= 0) return `${SERVICE}.service has no main process`;
    let exe: string;
    try {
        exe = await readlink(join(l.proc, String(pid), 'exe'));
    } catch {
        return `the program of process ${pid} cannot be read`;
    }
    const dir = await realpath(release);
    return exe.startsWith(dir + sep) ? null : `the main process ${pid} runs ${exe}, not a program of ${dir}`;
}
