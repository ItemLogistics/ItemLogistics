import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const maintenance = {
    key: 'maintenance', name: N('Maintenance'), icon: 'bi-tools', enabledByDefault: false,
    description: N('Track service schedules, send items out to vendors, and get due / overdue alerts.'),
    panel: true, // how it works
    links: [
        { label: N('Manage Vendors'), href: '/Settings?tab=vendors', icon: 'bi-truck' },
        { label: N('Maintenance Due Report'), href: '/Reports?tab=maintenance', icon: 'bi-bar-chart', needs: 'reports' },
    ],
    tables: ['MaintenanceSchedules', 'MaintenanceVisits', 'Vendors'],
    texts: { de },
} as const satisfies Module;
