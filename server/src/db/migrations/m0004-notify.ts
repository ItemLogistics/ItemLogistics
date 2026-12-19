// m0004_notify: the queue of notifications (#65 step 6), two tables of Node's own (not in EF's model).
//   - Notifications: the outbox. Producers only insert (.NET inside the stock transaction, Node at a sign-in); Node
//     deletes old rows. Kind is 'notice' (told to people: a push now, a mail with #13) or 'event' (webhooks); Name says
//     which one (checkout, lowstock, login, item.checkout, ...); Payload is the JSON the producer wrote, never a secret;
//     Source is 'dotnet' or 'node'; CreatedAt is when the change was booked.
//   - NotificationDeliveries: the send state per target, written by Node only. Key is 32 random lower-case hex digits,
//     the same on every attempt (sent as X-ItemLogistics-Delivery). Channel is 'ntfy', 'webhook' or 'mail'; Target is
//     'ntfy', the WebhookEndpoints.Id as text or a mail address in lower case; Recipient (Users.Id) and GroupKey are for
//     the mails of #13. Body is the rendered content, set NULL for mail once done. State is 'pending', 'sending', 'sent',
//     'failed' or 'dropped'. A result is written only where ClaimToken still matches; LastResult is a short reason
//     ('200', 'timeout', 'expired', 'restore' ...), at most 200 characters and never a secret.
//   - NodeState 'notify.expanded-to': the highest Notifications.Id fanned out into deliveries, seeded 0 here, so a row
//     written between this migration and the sender's first run is not skipped.
// Times are unix milliseconds. AUTOINCREMENT on both: without it SQLite reuses an id after the newest rows are deleted,
// and a reused id at or below the mark would never be fanned out; it must never be dropped. No foreign keys: targets
// are resolved at each send. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const NOTIFY_TABLES = `
CREATE TABLE "Notifications" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_Notifications" PRIMARY KEY AUTOINCREMENT,
    "Kind" TEXT NOT NULL,
    "Name" TEXT NOT NULL,
    "Payload" TEXT NOT NULL,
    "Source" TEXT NOT NULL,
    "CreatedAt" INTEGER NOT NULL
);

CREATE INDEX "IX_Notifications_CreatedAt" ON "Notifications" ("CreatedAt");

CREATE TABLE "NotificationDeliveries" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_NotificationDeliveries" PRIMARY KEY AUTOINCREMENT,
    "NotificationId" INTEGER NOT NULL,
    "Key" TEXT NOT NULL,
    "Channel" TEXT NOT NULL,
    "Target" TEXT NOT NULL,
    "Recipient" INTEGER NULL,
    "GroupKey" TEXT NULL,
    "Body" TEXT NULL,
    "State" TEXT NOT NULL,
    "Attempts" INTEGER NOT NULL DEFAULT 0,
    "NextAt" INTEGER NOT NULL,
    "NotAfter" INTEGER NOT NULL,
    "ClaimToken" TEXT NULL,
    "LeaseUntil" INTEGER NULL,
    "CreatedAt" INTEGER NOT NULL,
    "DoneAt" INTEGER NULL,
    "LastResult" TEXT NULL
);

CREATE UNIQUE INDEX "IX_NotificationDeliveries_NotificationId_Channel_Target"
    ON "NotificationDeliveries" ("NotificationId", "Channel", "Target");

CREATE INDEX "IX_NotificationDeliveries_State_Channel_Target_Id"
    ON "NotificationDeliveries" ("State", "Channel", "Target", "Id");

CREATE INDEX "IX_NotificationDeliveries_DoneAt" ON "NotificationDeliveries" ("DoneAt");
`;

/** The mark, seeded 0; also in current.sql (types.ts seed). */
export const NOTIFY_SEED = `INSERT INTO "NodeState" ("Key", "Value") VALUES ('notify.expanded-to', '0');
`;

export const m0004: Migration = {
    id: 'm0004_notify',
    seed: NOTIFY_SEED,
    run(db): RowChanges {
        runScript(db, NOTIFY_TABLES);
        runScript(db, NOTIFY_SEED);
        return new Map([['NodeState', 1]]);
    },
};
