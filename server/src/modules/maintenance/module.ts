import { N, type Module } from '../manifest.ts';

export const maintenance = {
    key: 'maintenance', name: N('Maintenance'), icon: 'bi-tools', enabledByDefault: false,
    description: N('Track service schedules, send items out to vendors, and get due / overdue alerts.'),
    panel: true, // how it works
    links: [
        { label: N('Manage Vendors'), href: '/Settings?tab=vendors' },
        { label: N('Maintenance Due Report'), href: '/Reports?tab=maintenance', needs: 'reports' },
    ],
    tables: ['MaintenanceSchedules', 'MaintenanceVisits', 'Vendors'],
} as const satisfies Module;
