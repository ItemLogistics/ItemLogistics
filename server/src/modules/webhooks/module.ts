import { N, type Module } from '../manifest.ts';

export const webhooks = {
    key: 'webhooks', name: N('Webhooks & Integrations'), icon: 'bi-broadcast', enabledByDefault: false,
    description: N('Send signed JSON to external URLs when inventory events happen.'),
    panel: true, // the endpoints, rows with a secret each
    scripts: ['/js/settings-webhooks.js'],
    connections: [{ name: N('Webhooks & Integrations'), servers: N('addresses entered there'), hosts: [] }],
    tables: ['WebhookEndpoints'],
} as const satisfies Module;
