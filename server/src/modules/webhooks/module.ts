import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const webhooks = {
    key: 'webhooks', name: N('Webhooks & Integrations'), icon: 'bi-broadcast', enabledByDefault: false,
    description: N('Send JSON to external URLs when inventory events happen, signed if a shared secret is set.'),
    panel: true, // the endpoints, rows with a secret each
    scripts: ['/js/settings-webhooks.js'],
    connections: [{ name: N('Webhooks & Integrations'), servers: N('addresses entered there'), hosts: [] }],
    tables: ['WebhookEndpoints'],
    texts: { de },
} as const satisfies Module;
