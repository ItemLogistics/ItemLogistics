// m0003_signin: the tables of the sign-in kept in the database (#65 step 5), and the owner of a conversation.
//   - Sessions: one row per sign-in, written and read by Node only (not in EF's model). Id is the lower-case hex
//     SHA-256 of the cookie's token, never the token itself. Stamp and UserCreatedAt are the account's at the sign-in:
//     a new stamp, or another account under the same id after a restore, ends it. CreatedAt, ExpiresAt, RenewedAt and
//     EndedAt are unix milliseconds; ExpiresAt only ever moves forward. EndedAt is set by a sign-out, a restore or the
//     cap of sign-ins per account. Bridged marks a row derived from an old .AspNetCore.Cookies sign-in: only those can
//     be derived again, so only they are kept as ended rows for a while (the clean-up of step 5b).
//   - NodeState: small facts of Node's own, one row each (signin-data.ts).
//   - ChatConversations.UserId: the user who started the conversation, EF's create text of the model byte for byte.
//     Every conversation saved before has none and is shown to nobody. Deleting a user deletes their conversations.
// The database deletes a user's sessions with the user when foreign keys are on, as EF has them. Frozen: applied
// migrations never change.
import { converge, type Target } from '../rebuild.ts';
import { readSchema } from '../schema.ts';
import { openDb, runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const SIGNIN_TABLES = `
CREATE TABLE "Sessions" (
    "Id" TEXT NOT NULL CONSTRAINT "PK_Sessions" PRIMARY KEY,
    "UserId" INTEGER NOT NULL,
    "UserCreatedAt" TEXT NOT NULL,
    "Stamp" TEXT NOT NULL,
    "Persistent" INTEGER NOT NULL,
    "CreatedAt" INTEGER NOT NULL,
    "ExpiresAt" INTEGER NOT NULL,
    "RenewedAt" INTEGER NOT NULL,
    "EndedAt" INTEGER NULL,
    "Bridged" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "FK_Sessions_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX "IX_Sessions_UserId" ON "Sessions" ("UserId");

CREATE INDEX "IX_Sessions_ExpiresAt" ON "Sessions" ("ExpiresAt");

CREATE INDEX "IX_Sessions_EndedAt" ON "Sessions" ("EndedAt");

CREATE TABLE "NodeState" (
    "Key" TEXT NOT NULL CONSTRAINT "PK_NodeState" PRIMARY KEY,
    "Value" TEXT NOT NULL
);
`;

export const CONVERSATION_OWNER = `
CREATE TABLE "ChatConversations" (
    "Id" INTEGER NOT NULL CONSTRAINT "PK_ChatConversations" PRIMARY KEY AUTOINCREMENT,
    "CreatedAt" TEXT NOT NULL,
    "LastMessageAt" TEXT NOT NULL,
    "UserId" INTEGER NULL,
    CONSTRAINT "FK_ChatConversations_Users_UserId" FOREIGN KEY ("UserId") REFERENCES "Users" ("Id") ON DELETE CASCADE
);

CREATE INDEX "IX_ChatConversations_UserId" ON "ChatConversations" ("UserId");
`;

let shape: Target | undefined;

/** ChatConversations with its owner, read back from an in-memory database, so the texts are what SQLite stores. */
function ownerTarget(): Target {
    if (shape) return shape;
    const db = openDb(':memory:');
    try {
        runScript(db, 'CREATE TABLE "Users" ("Id" INTEGER NOT NULL CONSTRAINT "PK_Users" PRIMARY KEY AUTOINCREMENT);');
        runScript(db, CONVERSATION_OWNER);
        const objects = readSchema(db).filter((o) => o.table === 'ChatConversations');
        shape = { tables: objects.filter((o) => o.type === 'table'), indexes: objects.filter((o) => o.type === 'index') };
        return shape;
    } finally {
        db.close();
    }
}

export const m0003: Migration = {
    id: 'm0003_signin',
    run(db, context): RowChanges {
        runScript(db, SIGNIN_TABLES);
        converge(db, ownerTarget(), {
            mayDrop: new Set(), orphansToNull: new Set(), mayAdd: new Set(['ChatConversations.UserId']), scratch: 'm0003',
            note: context.note,
        });
        return new Map();
    },
};
