import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// Its code is in src/audit: the recorder runs in every write of the server (lib/db-access.ts) and asks itself whether it is on
export const audit = {
    key: 'audit', name: N('Audit History'), icon: 'bi-shield-check', enabledByDefault: false,
    description: N('Records who changed what and when, with the old and the new value. Entries cannot be edited.'),
    tables: ['AuditEntries', 'AuditValues', 'AuditCuts'],
    texts: { de },
} as const satisfies Module;
