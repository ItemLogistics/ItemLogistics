// A stock change (#65 step 10): everything one booking writes, in one BEGIN IMMEDIATE on the shared database file, so it
// is saved whole or not at all, and no number it checked can change before it writes (server/README.md "One database
// file").
//
// Every function that books takes a StockChange first, and only bookStock makes one: the type is exported, the class is
// not, so no write in this folder can run outside the transaction (tests/scripts/stock-writes.test.mjs relies on it).
//
// The messages of a change (push notices, webhook events) are collected in order and written into the outbox of the
// notifications after the body, before the commit: a message exists if and only if its change is saved.
import type { Who } from '../audit/who.ts';
import { efDate, int, keepStatements, run, type Db } from '../db/db.ts';
import { enqueueMany, type Kind } from '../db/notify-queue.ts';
import type { DbAccess, WriteOptions } from '../lib/db-access.ts';
import { toJson, type Json } from '../lib/dotnet-json.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import type { PlaceInCheck } from './check-places.ts';

/** Who books, as logs and movements keep it: the account's Id and login name; for the Public API null and api:<name of the key>. */
type Actor = { readonly id: number | null; readonly username: string };

function actorOf({ id, username, key }: Who): Actor {
    if (key !== undefined) return { id: null, username: `api:${key.name}` };
    if (username === null) throw new Error('a booking needs the name of who makes it');
    return { id, username };
}

/** A push message about one item. A batch sends one message with a line for each. */
export interface ItemPush {
    readonly out: boolean;
    readonly item: string;
    readonly who: string;
    readonly quantity: number;
    /** The check place the pieces came back to (#9); only there when they did. */
    readonly check?: string;
    /** The machine a part was installed in, or taken out of (#11); only there for a part. */
    readonly machine?: string;
}

type Payload = { readonly [key: string]: Json };
interface Message {
    readonly kind: Kind;
    readonly name: string;
    readonly payload: Payload;
}

/** A rule said no: nothing is written, and the message, in the language of the change, is the answer. */
export class Refused extends Error {}

/** One answer to the question where a piece is: an open checkout, or 0 when it is on none. */
export interface Choice {
    readonly recordId: number;
    /** Who has it; in check the name of the place, and with 0 that of its shelf, if it has one. */
    readonly holder: string | null;
    readonly quantity: number;
    readonly check?: true;
    /** Parts that are expected back from the client who has their machine; others in the same one stay there. */
    readonly comesBack?: true;
}

/** The numbered pieces a lost one without a number can be; must: only one of them is an answer. */
export interface Which {
    readonly pieces: readonly { readonly id: number; readonly serialNumber: string }[];
    readonly must: boolean;
}

/** The seal a question is about (#460, seal-rules.ts), and the check places a piece can go to, by name, each with the number of pieces in check there. */
export interface SealAsked {
    readonly id: number;
    readonly number: string;
    /** The piece it is on, or was */
    readonly unitId: number;
    readonly places?: readonly PlaceInCheck[];
    /** It ended already, so that only the check place is asked for */
    readonly mustCheck?: true;
}

/** A rule needs an answer first: nothing is written, and the same request comes again with it (unit-edit.ts, write-off.ts, seal-rules.ts). */
export class Question extends Refused {
    readonly ask: 'product' | 'quantity' | 'back' | 'where' | 'which' | 'seal' | 'openSeal';
    /** The quantity a yes leaves the item with; undefined when the question is not about it. */
    readonly quantity: number | undefined;
    /** What can be answered to 'where'. */
    readonly choices: readonly Choice[] | undefined;
    /** What can be answered to 'which'. */
    readonly which: Which | undefined;
    /** What 'seal' is about: whether it is intact, or where its piece goes; and 'openSeal': it has to be opened first. */
    readonly seal: SealAsked | undefined;
    constructor(message: string, ask: Question['ask'], quantity?: number, choices?: readonly Choice[], which?: Which, seal?: SealAsked) {
        super(message);
        [this.ask, this.quantity, this.choices, this.which, this.seal] = [ask, quantity, choices, which, seal];
    }
}

/** Less in stock than was asked for. */
export class NotEnough extends Refused {
    readonly requested: number;
    readonly available: number;
    constructor(message: string, requested: number, available: number) {
        super(message);
        [this.requested, this.available] = [requested, available];
    }
}

/** A stock change under way: only bookStock makes one, inside BEGIN IMMEDIATE. */
class StockChange {
    readonly db: Db;
    readonly actor: Actor;
    /** One time for the whole change. */
    readonly now: Date;
    /** now as EF writes a date. */
    readonly at: string;
    readonly t: Translate;
    private readonly messages: Message[];
    private readonly pushes: ItemPush[] | null;

    constructor(db: Db, actor: Actor, now: Date, t: Translate, messages: Message[], pushes: ItemPush[] | null) {
        [this.db, this.actor, this.now, this.at, this.t] = [db, actor, now, efDate(now), t];
        [this.messages, this.pushes] = [messages, pushes];
    }

    /** A line of the activity log about an item; the details are English. */
    log(action: string, itemId: number, details: string): void {
        run(this.db, `INSERT INTO "ActivityLogs" ("UserId", "Username", "Action", "EntityType", "EntityId", "Details", "Timestamp")
            VALUES (?, ?, ?, 'InventoryItem', ?, ?, ?)`, this.actor.id === null ? null : int(this.actor.id), this.actor.username, action,
        int(itemId), details, this.at);
    }

    /** A push notice, sent when the change is saved. */
    notice(name: string, payload: Payload): void {
        this.messages.push({ kind: 'notice', name, payload });
    }

    /** A webhook event, sent when the change is saved. */
    event(name: string, payload: Payload): void {
        this.messages.push({ kind: 'event', name, payload });
    }

    /** A push message about one item: alone() queues it, or in a batch it becomes a line of the batch's one message. */
    push(push: ItemPush, alone: () => void): void {
        if (this.pushes === null) alone();
        else this.pushes.push(push);
    }
}
export type { StockChange };

/**
 * Books: runs body in one stock change, writes its messages and commits. Any throw rolls everything back. While the
 * database is busy or writes are held (db-access.ts), it is tried again until the deadline, each time with a new change, so
 * body must touch nothing outside; then the busy error is thrown (isBusy) and nothing is booked. request: guard.ts
 * bookingTime(c), so that one its client has left, or that waited too long, is not booked, as it may be sent again (null: no request).
 * batch: its pushes become one message (ItemPush). many: thousands of rows, so each statement is prepared only once.
 */
export function bookStock<T>(access: DbAccess, who: Who, t: Translate, now: () => number, body: (change: StockChange) => T,
    options: { readonly request: WriteOptions | null; readonly batch?: boolean; readonly many?: boolean }): Promise<T> {
    const actor = actorOf(who);
    const work = (db: Db): T => {
        const at = now();
        const messages: Message[] = [];
        const pushes: ItemPush[] | null = options.batch === true ? [] : null;
        const result = body(new StockChange(db, actor, new Date(at), t, messages, pushes));
        if (pushes !== null && pushes.length > 0)
            messages.push({ kind: 'notice', name: 'batch', payload: { pushes: pushes.map(({ out, item, who, quantity, check, machine }) =>
                ({ out, item, who, quantity, ...(check === undefined ? {} : { check }), ...(machine === undefined ? {} : { machine }) })) } });
        enqueueMany(db, messages.map((m) => [m.kind, m.name, toJson(m.payload, 'default')]), at);
        return result;
    };
    return access.write(who, options.many === true ? (db) => keepStatements(db, () => work(db)) : work, options.request ?? {});
}
