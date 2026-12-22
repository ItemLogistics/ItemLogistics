// What a visitor of the Settings page may do (#65 step 11). Here and not in tabs.ts, which imports every tab: a tab that imported
// it back would be read before it is there.
import type { Visitor } from './types.ts';

export const isAdmin = (v: Visitor): boolean => v.roles.includes('Admin');
/** Admin or Manager */
export const isWriter = (v: Visitor): boolean => isAdmin(v) || v.roles.includes('Manager');
