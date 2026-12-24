// m0013_accent_color (#199): the colour of the app an account chose ("My Account"), a key of accounts/accent.ts; NULL is
// petrol. ALTER TABLE adds the column in place, so no row of the accounts is copied, and it adds no rows. A release before
// this one does not read the column. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const ACCENT_COLOR = `
ALTER TABLE "Users" ADD COLUMN "AccentColor" TEXT NULL;
`;

export const m0013: Migration = {
    id: 'm0013_accent_color',
    run(db): RowChanges {
        runScript(db, ACCENT_COLOR);
        return new Map();
    },
};
