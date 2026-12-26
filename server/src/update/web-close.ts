// The end of an answer for the browser (web.json, web-files.ts): what is remembered of the run (web-state.ts) comes
// first, the answer `done` last, so an answer that is done never hides a pause or a blocked version that was not
// written. The run itself does it (web-run.ts), or, when it was killed, whoever finds the answer still running:
// `update.mjs ended` and the resume before the next start of the app.
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readSmall, stamp } from './files.ts';
import { liveHolder } from './lock.ts';
import { printable } from './log.ts';
import type { Layout } from './paths.ts';
import { BEFORE_STOP, readState, TOUCHED, type RunRecord } from './state.ts';
import { readStatus } from './status.ts';
import type { Outcome } from './steps.ts';
import { UpdateRefused, type Refusal } from './verify.ts';
import { isSuccess, isWebResult, MAX_MESSAGE, runningAnswer, writeAnswer, type Answer, type WebResult } from './web-files.ts';
import { recordRun } from './web-state.ts';

export type Clock = () => Date;

export interface End extends Refusal {
    readonly result: WebResult;
    readonly message: string;
}

/** The answer as it is once the request has ended. next: from when the next one is taken. */
export const endedAnswer = (answer: Answer, { result, message, code, needMb, freeMb }: End, next: string | null): Answer => ({
    ...answer, state: 'done', result, code: isSuccess(result) || result === 'interrupted' ? null : code ?? 'other',
    needMb: needMb ?? null, freeMb: freeMb ?? null, next, message: printable(message).slice(0, MAX_MESSAGE), finished: new Date().toISOString(),
});

/** Ends the answer to a run that took the lock. */
export async function closeAnswer(l: Layout, answer: Answer, end: End, clock: Clock): Promise<void> {
    const next = await recordRun(l, { to: answer.to, updated: isSuccess(end.result), stopped: answer.stopped }, clock()).catch((error: unknown) => {
        // A state that is not valid refuses every request anyway; one that cannot be written has to be written first.
        if (error instanceof UpdateRefused) return null;
        throw error;
    });
    await writeAnswer(l.webFile, endedAnswer(answer, end, next));
}

/** The line in the run log that names the request the run is for. */
export const requestLine = (id: string): string => `asked for in the browser, request ${id}`;

/**
 * Ends the answer of a run that was killed. One that had not stopped the app changed nothing, so its log goes, as it
 * does when such a run ends by itself: the journal has the lines, and only so many logs are kept (prune.ts). An older
 * log stays even if the app used the id before.
 */
async function closeKilled(l: Layout, answer: Answer, end: End, clock: Clock): Promise<void> {
    const logs = answer.stopped ? [] : await readdir(l.state).catch(() => [] as string[]);
    const since = stamp(new Date(answer.started ?? 0));
    for (const name of logs.filter((n) => /^\d{8}T\d{6}Z-apply(-\d+)?\.log$/.test(n) && n.slice(0, since.length) >= since)) {
        const path = join(l.state, name);
        const text = await readSmall(path, 1024 * 1024).catch(() => null);
        if (text?.includes(requestLine(answer.id))) await rm(path, { force: true }).catch(() => {});
    }
    await closeAnswer(l, answer, end, clock);
}

const LOST = 'the run was ended from outside before it could say how it went (it was killed, or the power was cut)';

/**
 * Ends an answer that is still running although its run is gone and no run is open. The run may have been killed
 * between status.json and the answer: then status.json knows the result, but no longer the reason of a refusal.
 */
export async function closeLeft(l: Layout, clock: Clock): Promise<void> {
    // Looked at before and after the answer: a run writes it only while it holds the lock.
    if ((await runningAnswer(l.webFile)) === null || await liveHolder(l)) return;
    const answer = await runningAnswer(l.webFile);
    if (answer === null || await liveHolder(l) || (await readState(l)) !== null) return;
    const last = await readStatus(l);
    const known = last !== null && (last.command === 'apply' || last.command === 'resume') && answer.kind === 'update' && isWebResult(last.result)
        && answer.to !== null && last.to === answer.to && Date.parse(last.started ?? '') >= Date.parse(answer.started ?? '');
    await closeKilled(l, answer, known
        ? { result: last.result as WebResult, message: last.message ?? '', ...(last.databaseStays ? { code: 'kept' } : {}) }
        : { result: 'interrupted', message: LOST }, clock);
}

const isOf = (answer: Answer, open: RunRecord | null): open is RunRecord =>
    open?.command === 'apply' && answer.kind === 'update' && answer.to === open.to;

/** Whether a resume just cleared up after a run from the browser that had not stopped the app: status.json then stays as it is. */
export async function endedBeforeStop(l: Layout, open: RunRecord | null, outcome: Outcome): Promise<boolean> {
    const answer = await runningAnswer(l.webFile).catch(() => null);
    return answer !== null && !answer.stopped && isOf(answer, open) && BEFORE_STOP.includes(open.step) && outcome.result === 'interrupted';
}

/** Ends the answer of the run that a resume finished: with the outcome of the resume. */
export async function closeResumed(l: Layout, open: RunRecord | null, outcome: Outcome, clock: Clock): Promise<void> {
    const answer = await runningAnswer(l.webFile);
    if (answer === null) return;
    if (!isOf(answer, open) || !isWebResult(outcome.result)) return await closeLeft(l, clock);
    const code = outcome.databaseStays ? 'kept' : TOUCHED.includes(open.step) ? 'start' : 'other';
    await closeKilled(l, answer, { result: outcome.result, message: outcome.message, code }, clock);
}
