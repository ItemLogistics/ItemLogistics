// Every migration, in the order they run. An applied migration never changes (db-frozen.test.ts pins their texts);
// a change of the tables is a new migration at the end. Step 5 of #65 adds m0003 (the sign-in sessions).
import { m0001 } from './m0001-adopt.ts';
import { m0002 } from './m0002-normalize.ts';
import type { Migration } from './types.ts';

export const MIGRATIONS: readonly Migration[] = [m0001, m0002];
