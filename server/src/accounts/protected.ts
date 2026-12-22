// Whether an admin may change the protected settings; one rule for every place that asks.
import { firstAdmin, isHosted } from '../activity/recent.ts';
import type { Db } from '../db/sqlite.ts';

/** null: nobody is known to ask. The role is checked before. */
export const mayManageProtected = (db: Db, userId: number | null): boolean =>
    !isHosted() || (userId !== null && userId === firstAdmin(db));
