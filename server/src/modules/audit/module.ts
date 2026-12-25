import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// Its code is in src/audit: the recorder runs in every write of the server (lib/db-access.ts) and asks itself whether it is on
const years = <V extends string>(value: V) => ({ value, label: N('{0} years'), count: Number(value) });

export const audit = {
    key: 'audit', name: N('Audit History'), icon: 'bi-shield-check', enabledByDefault: true,
    description: N('Records who changed what and when, with the old and the new value. Entries cannot be edited.'),
    form: {
        // Not less than a year, so that nobody empties the history in a day. What deletes them is audit/cut.ts
        keep: {
            type: 'choice', key: 'module.audit.keep', label: N('Keep entries'), default: 'forever',
            options: [{ value: 'forever', label: N('Forever') }, { value: '1', label: N('{0} year'), count: 1 }, years('2'), years('3'), years('5'), years('10')],
            hint: N('Older entries are deleted once a day. This cannot be undone.'),
        },
    },
    panel: true, // its size and its end, the last check and "Check now"
    links: [{ label: N('Show the entries'), href: '/Reports?tab=audit', icon: 'bi-list-ul', needs: 'reports' }],
    scripts: ['/js/settings-audit.js'],
    tables: ['AuditEntries', 'AuditValues', 'AuditCuts'],
    texts: { de },
} as const satisfies Module;
