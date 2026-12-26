// `update.mjs run` and `update.mjs ended` (docs/offline-updates.md, section 4.3): root's side of a request from
// the browser. Neither takes an argument. run takes one request out of the inbox (inbox.ts), makes every check itself on
// bytes it holds, installs the package with the steps of `apply` (apply.ts), or changes the certificate (cert-request.ts),
// and leaves the answer in web.json (web-files.ts), which the app reads. A request can only ask for a genuine newer
// package or for a certificate with names this server has already. What differs from the terminal:
//   - it starts no app that somebody has stopped, and refuses while `web-off` is there or within the pause (web-state.ts);
//   - while the app runs it starts no program as the service user, and it touches the data folder only when no process
//     of that user is left after the stop;
//   - a run that ends before the stop changes nothing: status.json keeps the last real update, its log is removed;
//   - a version for which the app was stopped without success is refused from then on.
// ended comes after every end of run, also a kill: it ends the answer and brings back the app that the run had stopped.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { NameRefused } from '../tls/names.ts';
import { appProcesses } from './app-processes.ts';
import { applyPackage, requireInstalled } from './apply.ts';
import type { CertContext } from './cert-args.ts';
import { fillLocked, isNoted, noteLocked, noteWhenFree } from './cert-lock.ts';
import { changeCertificate, checkCertRequest, noteKilled } from './cert-request.ts';
import { CertRefused } from './cert-store.ts';
import { failedEntry } from './failed.ts';
import { lstatOrNull, syncDir } from './files.ts';
import { openInbox, removeFrom, REQUEST, takeRequest, type Inbox, type Taken } from './inbox.ts';
import { liveHolder, takeLock, type Lock } from './lock.ts';
import { locked, refusal, resumeCommand, type Context, type Ending } from './locked.ts';
import { Log, printable } from './log.ts';
import { layout, SERVICE, WEB_PATH_UNIT, type Layout } from './paths.ts';
import { activeState, systemctl, type Systemctl } from './service.ts';
import type { PackageSource } from './staging.ts';
import { LEFT_OPEN, readState, refuseOpen } from './state.ts';
import type { Env, Outcome } from './steps.ts';
import { checkSigned, checkVersions, MAX_PACKAGE, openRegular, readSignedFile, refusalOf, UpdateRefused } from './verify.ts';
import { closeAnswer, closeLeft, endedAnswer, requestLine, type Clock, type End } from './web-close.ts';
import { isWebResult, newAnswer, parseRequest, runningAnswer, writeAnswer, type Answer, type Asked, type Request } from './web-files.ts';
import { pausedUntil, readWebState } from './web-state.ts';

/** The kinds of request this updater takes. */
export const KINDS = ['update', 'cert'] as const;

/** How long the processes of the service user have to end after the stop, and how long ended waits for the lock. */
export const WAIT_MS = 10_000;

/** What both commands work with. */
interface Tools {
    readonly context: Context;
    readonly l: Layout;
    readonly sc: Systemctl;
    readonly log: Log;
    readonly clock: Clock;
    readonly waitMs: number;
}

const tools = (context: Context): Tools => {
    const l = layout(context.root);
    return {
        context, l, sc: context.systemctl ?? systemctl(l), log: new Log(context.io), clock: () => context.now ?? new Date(),
        waitMs: context.waitMs ?? WAIT_MS,
    };
};

const words = (error: unknown): string => printable(error instanceof Error ? error.message : String(error));

/** Asks again until done gives true or the time is over; what it gave last. */
async function until(waitMs: number, done: () => Promise<boolean>): Promise<boolean> {
    const end = performance.now() + waitMs;
    for (;;) {
        if (await done()) return true;
        if (performance.now() >= end) return false;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

/** A request that may still lie there would start the unit without end. The next start of the app starts the watching again. */
async function stopWatching({ sc, log }: Tools): Promise<void> {
    const r = await sc('stop', '--no-block', WEB_PATH_UNIT);
    log.error(r.code === 0 ? `${WEB_PATH_UNIT} is stopped until the app starts again: no more requests are taken`
        : `${WEB_PATH_UNIT} could not be stopped: ${printable(r.stderr.trim())}`);
}

/** Once the app was stopped: a request written meanwhile is of nobody who saw how this one ended. */
async function clearRequest(t: Tools): Promise<void> {
    try {
        await removeFrom(await openInbox(t.l), REQUEST);
    } catch (error) {
        t.log.error(`the inbox could not be cleared: ${words(error)}`);
        await stopWatching(t);
    }
}

/** The two files of an id. Each is opened once for each check, never by a name that is not the id's. */
const signatureName = (id: string): string => `${id}.sig.json`;
const packageName = (id: string): string => `${id}.tar.gz`;

async function removeFiles({ log }: Tools, inbox: Inbox, id: string): Promise<void> {
    for (const name of [signatureName(id), packageName(id)]) {
        await removeFrom(inbox, name).catch((error: unknown) => log.error(`${name} stays in the inbox: ${words(error)}`));
    }
}

/** Checks 1 to 4 and what did not succeed here before; the size the package must have. */
async function checkVersion(t: Tools, sigFile: string): Promise<{ size: number }> {
    const { l } = t;
    const from = await requireInstalled(t);
    const { manifest } = checkSigned(sigFile, t.context.keys);
    checkVersions(manifest, from);
    const to = manifest.version;
    if (await failedEntry(l, to) || (await readWebState(l)).blocked.includes(to)) {
        throw new UpdateRefused(4, `an update to ${to} did not succeed here before; from the browser it is not tried again. `
            + 'At the server: sudo itemlogistics-update apply --reinstall', { code: 'failed-before' });
    }
    return { size: manifest.file.size };
}

/** Refuses what needs no lock: switched off, an app that is down, the pause, an open run. */
async function checkMoment({ l, sc, clock }: Tools): Promise<void> {
    if (await lstatOrNull(l.webOffFile)) {
        throw new UpdateRefused(0, 'requests from the browser are switched off at the server', { code: 'off' });
    }
    await requireRunning(sc);
    const pause = pausedUntil(await readWebState(l), clock());
    if (pause !== null) throw new UpdateRefused(0, `the next request is taken from ${pause} on`, { code: 'wait' });
    await refuseOpen(l);
}

async function requireRunning(sc: Systemctl): Promise<void> {
    const state = await activeState(sc);
    if (state !== 'active') {
        throw new UpdateRefused(0, `${SERVICE} is ${state || 'in an unknown state'}, not active; a request does not start or stop it`, { code: 'stopped' });
    }
}

/** Refuses while a process of the service user is left: nothing may change the data folder but the updater. */
async function requireAlone({ l, waitMs }: Tools, uid: number): Promise<void> {
    let left = 'unknown';
    const alone = await until(waitMs, async () => {
        const ids = await appProcesses(l, uid);
        left = ids.slice(0, 10).join(', ');
        return ids.length === 0;
    }).catch((error: unknown) => {
        left = words(error);
        return false;
    });
    if (!alone) {
        throw new UpdateRefused(0, `processes of the user ${uid} are left after the stop (${left}); the data was not touched`, { code: 'process' });
    }
}

const failure = (error: unknown, stopped = false): End => {
    if (error instanceof UpdateRefused) return { result: 'refused', message: refusal(error), ...refusalOf(error) };
    if (!stopped && (error instanceof CertRefused || error instanceof NameRefused)) return { result: 'refused', message: `refused: ${words(error)}` };
    return { result: 'failed', message: `${words(error)}${stopped ? '' : ' (the app was not stopped)'}` };
};

const appIsUp = async ({ sc }: Tools): Promise<boolean> => ['active', 'activating'].includes(await activeState(sc));

/** Starts the app without waiting for it. 0 when systemd took the order. */
async function startAgain({ sc, log }: Tools, verb: 'start' | 'restart', why: string): Promise<number> {
    log.info(`${verb}ing ${SERVICE}: ${why}`);
    const r = await sc(verb, '--no-block', `${SERVICE}.service`);
    if (r.code !== 0) log.error(`systemctl ${verb} ${SERVICE} failed: ${printable(r.stderr.trim())}`);
    return r.code === 0 ? 0 : 1;
}

/** One request with a valid id, from the first check to the answer. */
class WebRun {
    private answer: Answer;
    /** The answer says running: only the end of the run, or `ended`, may change it. */
    private published = false;
    /** The new version was about to be started. */
    private launched = false;
    private readonly t: Tools;
    private readonly inbox: Inbox;
    private readonly id: string;
    /** What a request for a certificate asks for; null when it is not of its form. */
    private readonly asked: Asked | null;

    constructor(t: Tools, inbox: Inbox, request: Request) {
        this.t = t;
        this.inbox = inbox;
        this.id = request.id;
        this.asked = request.asked ?? null;
        this.answer = newAnswer(request.id, request.kind, new Date());
    }

    /** Answers a request that did not get as far as the lock, or whose run could not say that it began. Exit code 1. */
    async refuse(error: unknown): Promise<number> {
        const { l, log, clock } = this.t;
        const end = failure(error);
        log.error(printable(end.message));
        const next = await readWebState(l).then((s) => pausedUntil(s, clock()), () => null);
        await writeAnswer(l.webFile, endedAnswer(this.answer, end, next));
        return 1;
    }

    async run(): Promise<number> {
        const { t, inbox } = this;
        let sigFile: string;
        try {
            await checkMoment(t);
        } catch (error) {
            // The files may be right: they stay for the app, which clears them or asks again.
            return await this.refuse(error);
        }
        try {
            const from = await requireInstalled(t);
            this.answer = { ...this.answer, from };
            sigFile = await readSignedFile(join(inbox.dir, signatureName(this.id)), inbox.rule);
            this.answer = { ...this.answer, to: checkSigned(sigFile, t.context.keys).manifest.version };
            // Only to save the lock and a log: what counts is found once more with the lock held.
            const { size } = await checkVersion(t, sigFile);
            const opened = await this.tarball(false).open();
            await opened.handle.close();
            if (opened.size !== size) throw new UpdateRefused(5, `the package has ${opened.size} bytes, the manifest says ${size}`);
        } catch (error) {
            await removeFiles(t, inbox, this.id);
            return await this.refuse(error);
        }
        try {
            // The name decides that the app may start where the run starts it itself (busyResume in locked.ts).
            return await locked(t.context, 'apply', (env) => this.install(env, sigFile), this.ending);
        } catch (error) {
            if (!this.published) return await this.refuse(error);
            // The app may be stopped or a run open: `ended` looks at what is left and ends the answer.
            t.log.error(`the run broke off: ${words(error)}`);
            return 1;
        }
    }

    /** A request for a certificate. */
    async change(): Promise<number> {
        const { t, asked } = this;
        const { l, log } = t;
        const context: CertContext = {
            ...t.context, io: { out: (line) => log.info(printable(line)), err: (line) => log.error(printable(line)) }, startsAgain: true,
            beforeStop: () => this.markStopped(), afterStop: () => requireAlone(t, this.inbox.rule.owner),
        };
        let lock: Lock;
        try {
            await checkMoment(t);
            // Only to save the lock and the pause after it: what counts is found once more with the lock held. An error
            // is left to that second look, as another command may be changing the files just now.
            await checkCertRequest(asked, context, l).catch(async (error: unknown) => {
                if (!(error instanceof UpdateRefused)) return;
                await this.noteAgain(context);
                throw error;
            });
            lock = await takeLock(l, 'cert web', (line) => log.info(line));
        } catch (error) {
            return await this.refuse(error);
        }
        try {
            await refuseOpen(l);
            await writeAnswer(l.webFile, this.answer);
            this.published = true;
            let end: End;
            try {
                await fillLocked(l, context);
                end = await changeCertificate(asked, context, l);
            } catch (error) {
                end = failure(error, this.answer.stopped);
            }
            if (this.answer.stopped) {
                await clearRequest(t);
                // Whatever the way back could not do: the settings are those from before or the same again, and both
                // certificates are without a password, so the app can start with either of them.
                if (end.result !== 'changed' && !await appIsUp(t) && await startAgain(t, 'start', 'it ran before the request') !== 0) {
                    end = { ...end, message: `${end.message}. The app could not be started: sudo systemctl start itemlogistics` };
                }
            }
            await noteLocked(l, context);
            (end.result === 'changed' ? log.info : log.error).call(log, printable(end.message));
            await closeAnswer(l, this.answer, end, t.clock);
            return end.result === 'changed' ? 0 : 1;
        } catch (error) {
            if (!this.published) return await this.refuse(error);
            log.error(`the run broke off: ${words(error)}`);
            return 1;
        } finally {
            await lock.release();
        }
    }

    /**
     * The app chose from the list in status.json. When that is not what root sees now, such as after a new address, it is
     * written again before the refusal: a page loaded again then offers what can be asked for. The answer says running
     * meanwhile, so the renewal waits for this moment too.
     */
    private async noteAgain(context: CertContext): Promise<void> {
        const { l, log } = this.t;
        try {
            if (await isNoted(l, context)) return;
            await noteWhenFree(l, context, 'cert web', async () => {
                await refuseOpen(l);
                await writeAnswer(l.webFile, this.answer);
            });
        } catch (error) {
            log.error(`the certificates in status.json were not noted again: ${words(error)}`);
        }
    }

    /** The app is about to be stopped. On the disk before the stop: `ended` starts the app again only when it reads this. */
    private async markStopped(): Promise<void> {
        await requireRunning(this.t.sc);
        const stopped = { ...this.answer, stopped: true };
        await writeAnswer(this.t.l.webFile, stopped);
        this.answer = stopped;
    }

    /** The package in the inbox. Its names go as soon as it is open: what was opened is what is copied and checked. */
    private tarball(remove: boolean): PackageSource {
        const { inbox, id, t } = this;
        return {
            name: 'the package',
            open: async () => {
                const file = await openRegular(join(inbox.dir, packageName(id)), MAX_PACKAGE, 5, inbox.rule);
                if (remove) await removeFiles(t, inbox, id);
                return file;
            },
        };
    }

    private async install(env: Env, sigFile: string): Promise<Outcome> {
        const { t, inbox } = this;
        // An open run is not this one's: without `running` nobody ends it in the name of this request.
        await refuseOpen(t.l);
        this.answer = { ...this.answer, from: await requireInstalled(t) };
        // On the disk before the answer: whoever ends the answer of a killed run finds its log by this line.
        env.log.info(requestLine(this.id));
        await env.log.sync();
        await writeAnswer(t.l.webFile, this.answer);
        this.published = true;
        try {
            await checkVersion(t, sigFile);
            return await applyPackage({
                ...env,
                record: async (step, detail) => {
                    await env.record?.(step, detail);
                    this.launched ||= step === 'start';
                },
                beforeStop: () => this.markStopped(),
                afterStop: () => requireAlone(t, inbox.rule.owner),
            }, { sigFile, tarball: this.tarball(true) });
        } finally {
            await removeFiles(t, inbox, this.id);
        }
    }

    private readonly ending: Ending = {
        settle: async (env, outcome) => {
            if (!this.answer.stopped) return { outcome, keep: false };
            // Refused after the stop: nothing was switched and the data is as it was, so the set of this run is only in
            // the way of the good ones (prune.ts counts them).
            if (outcome.result !== 'refused' || !outcome.backup) return { outcome, keep: true };
            const set = join(env.l.backups, outcome.backup);
            let backup: string | undefined = outcome.backup;
            try {
                // The mark first, on the disk: a set that is only half removed must not count as a complete one.
                await rm(join(set, 'complete'), { force: true });
                await syncDir(set);
                backup = undefined;
                await rm(set, { recursive: true, force: true });
            } catch (error) {
                env.log.error(`the backup set ${outcome.backup} could not be removed: ${words(error)}`);
            }
            return { outcome: { ...outcome, backup }, keep: true };
        },
        closed: async (outcome) => {
            const { t } = this;
            if (this.answer.stopped) await clearRequest(t);
            const result = isWebResult(outcome.result) ? outcome.result : 'failed';
            await closeAnswer(t.l, this.answer, {
                result, message: outcome.message, ...(outcome.refusal ?? { code: outcome.databaseStays ? 'kept' : this.launched ? 'start' : 'other' }),
            }, t.clock);
        },
    };
}

/** `run`: one request. 0 when there is none or what it asked for was done, else 1. */
export async function webRun(context: Context): Promise<number> {
    const t = tools(context);
    let taken: Taken | null;
    try {
        taken = await takeRequest(t.l);
    } catch (error) {
        t.log.error(`the inbox cannot be used: ${words(error)}`);
        await stopWatching(t);
        return 1;
    }
    if (taken === null) {
        t.log.info('itemlogistics-update: no request in the inbox');
        return 0;
    }
    const request = taken.text === null ? null : parseRequest(taken.text, KINDS);
    if (taken.stuck !== null) {
        t.log.error(`the request could not be removed: ${printable(taken.stuck)}`);
        await stopWatching(t);
    }
    try {
        // An earlier run that was killed is ended first: its answer says whether the app was stopped for it.
        if (await runningAnswer(t.l.webFile)) {
            await webEnded(context);
            if (await runningAnswer(t.l.webFile)) throw new Error('an earlier run has not ended yet, so this request gets no answer');
        }
        if (!request) {
            t.log.error(`refused: ${taken.why === null ? 'the request is not valid' : printable(taken.why)}`);
            return 1;
        }
        const run = new WebRun(t, taken.inbox, request);
        if (taken.stuck !== null) {
            return await run.refuse(new UpdateRefused(0, `the request could not be removed from the inbox (${taken.stuck})`, { code: 'inbox' }));
        }
        if (!request.known) {
            return await run.refuse(new UpdateRefused(0, 'the request has a format or a kind that this updater does not know', { code: 'unknown' }));
        }
        return await (request.kind === 'cert' ? run.change() : run.run());
    } catch (error) {
        t.log.error(words(error));
        return 1;
    }
}

/**
 * `ended`: after every end of run. Nothing to do unless the answer still says running and no updater holds the lock.
 * An open run is finished by the resume, before the next start of the app where files may be half changed. The app is
 * started only when the run had stopped it.
 */
export async function webEnded(context: Context): Promise<number> {
    const t = tools(context);
    const { l, log } = t;
    if ((await runningAnswer(l.webFile)) === null) return 0;
    // Another command may just look at the lock, or refuse because of the open run: that takes a moment.
    if (!await until(t.waitMs, async () => (await liveHolder(l)) === null)) {
        log.info('another itemlogistics-update runs; the answer for the browser stays as it is');
        return 0;
    }
    const answer = await runningAnswer(l.webFile);
    if (answer === null) return 0;
    if (answer.stopped) await clearRequest(t);
    const later = (verb: 'start' | 'restart') => startAgain(t, verb, 'the run that stopped it was ended from outside');

    const open = await readState(l);
    // The resume runs before the app starts and puts the files back. With the app running a mere start would run only
    // the resume, which stops the app and leaves its start to others.
    if (open && LEFT_OPEN.includes(open.step)) return await later(await appIsUp(t) ? 'restart' : 'start');
    if (open) {
        const code = await resumeCommand(context, l);
        if (code !== 0) return code;
    } else {
        await noteKilled(l, context).catch((error: unknown) => log.error(`the certificates were not noted: ${words(error)}`));
        await closeLeft(l, t.clock);
    }
    return answer.stopped && !await appIsUp(t) ? await later('start') : 0;
}
