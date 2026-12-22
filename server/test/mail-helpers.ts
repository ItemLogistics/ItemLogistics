// Helpers of the tests of the mails about events and the summary (mail-*.test.ts, #13): a database file with mail set
// up, people and items, a plan on the clock of the sender's harness, and what it wrote.
import { DatabaseSync } from 'node:sqlite';
import type { Message } from '../src/notify/adapters/mail/index.ts';
import { createMailPlan, type MailPlan } from '../src/notify/mail-plan.ts';
import { deliveries, harness, MINUTE, notify, notifyDb, setting, sql, type Harness } from './notify-helpers.ts';
import { smtpOn, smtpServer } from './smtp-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

type Test = { after(fn: () => Promise<void> | void): void };

/** The email module and the sender's address; the server itself is set up by mailServer. */
export const mailReady = (file: string, on = true): void => {
    setting(file, 'module.email.enabled', String(on));
    setting(file, 'module.email.fromAddress', 'store@example.test');
};

/** Where the mails of a test go. Only this block knows how a mail leaves the server. */
export interface MailServer {
    /** Whom it was given a mail for, in order, also those it refused. */
    recipients(): string[];
    /** Refuses one mail for good: the nth from now on. */
    refuse(nth: number): void;
}
/** LastResult of a mail that was taken. */
export const SENT = '250';
export async function mailServer(t: Test, file: string): Promise<MailServer> {
    const smtp = await smtpServer(t);
    smtpOn(file, { port: String(smtp.port) });
    return {
        recipients: () => smtp.commands.filter((line) => line.startsWith('RCPT ')).map((line) => /<(.*?)>/.exec(line)![1]!),
        refuse: (nth) => {
            let left = nth;
            smtp.on = { RCPT: () => (--left === 0 ? '550 5.1.1 no such user' : undefined) };
        },
    };
}

export function person(file: string, id: number, role: number, address: string | null, options: { off?: string; active?: boolean } = {}): void {
    sql(file, `INSERT INTO Users (Id, Username, Email, PasswordHash, Role, IsActive, CreatedAt) VALUES (?, ?, ?, 'x', ?, ?, '2026-01-05 00:00:00')`,
        id, `user${id}`, address, role, options.active === false ? 0 : 1);
    if (options.off !== undefined) setting(file, `email.off.${id}`, options.off);
}

export function item(file: string, id: number, name: string, options: { quantity?: number; minimum?: number; type?: number; expiry?: string } = {}): void {
    sql(file, `INSERT INTO InventoryItems (Id, Name, Quantity, MinimumQuantity, ItemType, ExpiryDate, LocationRequired, IsPublic, IsMetadataMatched,
        CreatedAt, UpdatedAt, CreatedByUserId) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, '2026-01-05 00:00:00', '2026-01-05 00:00:00', 1)`,
    id, name, options.quantity ?? 10, options.minimum ?? 0, options.type ?? 0, options.expiry ?? null);
}

export const stock = (file: string, id: number, quantity: number): void => sql(file, 'UPDATE InventoryItems SET Quantity = ? WHERE Id = ?', quantity, id);

export interface PlanHarness extends Harness {
    readonly file: string;
    readonly plan: MailPlan;
    readonly server: MailServer;
    /** A row of Notifications at the clock's time. */
    notice(name: string, payload: unknown, kind?: string): number;
    /** A minute and a second later, one tick of the plan. */
    later(): Promise<void>;
    /** What the plan wrote: the mails, oldest first. */
    mails(): (Message & { target: string; user: number | null; group: string; state: string })[];
}

/**
 * A plan with mail set up and the Manager role ticked, after its first tick (which sets the marks); mona (4) and max (5)
 * are managers.
 */
export async function planHarness(t: Test, options: { roles?: string | null; first?: boolean } = {}): Promise<PlanHarness> {
    const file = notifyDb(t);
    mailReady(file);
    setting(file, 'general.timezone', 'UTC');
    if (options.roles !== null) setting(file, 'email.roles', options.roles ?? 'Manager');
    person(file, 4, 1, 'mona@example.test');
    person(file, 5, 1, 'max@example.test');
    const server = await mailServer(t, file);
    const h = harness(t, file);
    const plan = createMailPlan(h.ctx, repositoryTexts());
    t.after(() => plan.stop());
    if (options.first !== false) await plan.tick();
    return {
        ...h, file, plan, server,
        notice: (name, payload, kind = 'notice') => notify(file, kind, name, payload, h.clock.now()),
        later: async () => {
            h.clock.add(MINUTE + 1_000);
            await plan.tick();
        },
        mails: () => deliveries(file).filter((d) => d['Channel'] === 'mail').map((d) => ({
            ...(d['Body'] === null ? { to: '', subject: '', html: '', text: '' } : JSON.parse(String(d['Body'])) as Message),
            target: String(d['Target']), user: d['Recipient'] === null ? null : Number(d['Recipient']), group: String(d['GroupKey']), state: String(d['State']),
        })),
    };
}

/** The statements prepared while fn runs, with the time each took to come. */
export async function statements(fn: () => Promise<void>): Promise<{ sql: string; at: number }[]> {
    const seen: { sql: string; at: number }[] = [];
    const real = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, text: string, ...rest) {
        seen.push({ sql: text, at: performance.now() });
        return real.call(this, text, ...rest);
    };
    try {
        await fn();
    } finally {
        DatabaseSync.prototype.prepare = real;
    }
    return seen;
}

/** Makes statements fail while fn runs: `fails` gives the error's message, or null to let one through. */
export async function failing(fails: (sql: string) => string | null, fn: () => Promise<void>): Promise<void> {
    const real = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, text: string, ...rest) {
        const message = fails(text);
        if (message !== null) throw new Error(message);
        return real.call(this, text, ...rest);
    };
    try {
        await fn();
    } finally {
        DatabaseSync.prototype.prepare = real;
    }
}
