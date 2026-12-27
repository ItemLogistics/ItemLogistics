// The arguments and the context of itemlogistics-cert (cert.ts), shared by its command modules.
import { readFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { HostFacts } from '../tls/names.ts';
import type { Prompt } from './cert-tty.ts';
import type { Io } from './log.ts';
import type { Systemctl } from './service.ts';

export interface CertContext {
    readonly root: string;
    readonly io: Io;
    /** Test builds only (IL_TEST_NOW): the clock. */
    readonly now?: Date;
    /** Tests only: the host's name, /etc/hosts and interfaces. */
    readonly host?: HostFacts;
    /** Called when the app is about to stop: signals must not end the run from then on (main.ts). */
    readonly protect?: () => void;
    /** For a request from the browser (web-run.ts): the last look before the stop of the app, which may refuse it. */
    readonly beforeStop?: () => Promise<void>;
    /** The same right after the stop, before a file of the data folder is touched: a refusal starts the app again as it was. */
    readonly afterStop?: () => Promise<void>;
    /** The caller starts the app itself when the way back of a switch has to leave it stopped (web-run.ts). */
    readonly startsAgain?: boolean;
    /** Test builds only (IL_HEALTH_TIMEOUT): how long to wait for the new certificate and for health. */
    readonly healthTimeoutMs?: number;
    /** Tests only: how long one question to the app may take, 0 for no limit (else ASK_MS, service.ts). */
    readonly askMs?: number;
    /** Tests only: how long the renewal waits for a run from the browser (else WEB_WAIT_MS, lock.ts). */
    readonly webWaitMs?: number;
    /** Tests only. */
    readonly systemctl?: Systemctl;
    /** Tests only: the app's plain HTTP port for the health check (else the unit's, as the updater finds it). */
    readonly httpPort?: number;
    /** Tests only: the passphrases (else the terminal, cert-tty.ts). */
    readonly prompt?: Prompt;
}

export interface Options {
    readonly words: string[];
    readonly values: Map<string, string[]>;
    readonly switches: Set<string>;
}

const VALUED = new Set(['--site', '--domain', '--dns', '--ip', '--days', '--port', '--from', '--remove']);
/** Options whose value is one thing, not a comma-separated list. */
const SINGLE = new Set(['--site', '--port', '--from', '--days', '--remove']);

export function parse(args: readonly string[]): Options | null {
    const words: string[] = [];
    const values = new Map<string, string[]>();
    const switches = new Set<string>();
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        const [flag = '', inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg];
        if (VALUED.has(flag)) {
            const value = inline ?? args[++i];
            if (value === undefined) return null;
            const given = SINGLE.has(flag) ? [value] : value.split(',').filter(Boolean);
            // An empty value (--domain=) is wrong use, not "none": it would drop the default silently.
            if (given.length === 0 || given[0] === '') return null;
            values.set(flag, [...(values.get(flag) ?? []), ...given]);
        } else if (arg.startsWith('-')) {
            switches.add(arg);
        } else {
            words.push(arg);
        }
    }
    return { words, values, switches };
}

export async function hostFacts(context: Pick<CertContext, 'root' | 'host'>): Promise<HostFacts> {
    if (context.host) return context.host;
    const hosts = await readFile(join(context.root, 'etc/hosts'), 'utf8').catch(() => null);
    return { hostname: hostname(), hosts, interfaces: networkInterfaces() };
}

/** A time as "2026-12-18 10:00:00 UTC". */
export const day = (date: Date): string => date.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');

export const DAY = 86_400_000;
/** Whole days from now to end, rounded down. */
export const daysLeft = (now: Date, end: Date): number => Math.floor((end.getTime() - now.getTime()) / DAY);
/** Such a number in words, for an end that is still to come. */
export const daysText = (days: number): string => (days === 0 ? 'less than a day' : `${days} ${days === 1 ? 'day' : 'days'}`);
