import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** Seals on cases and servers (#460). The rules are in stock/seal-rules.ts */
export const seals = {
    key: 'seals', name: N('Seals'), icon: 'bi-shield-lock', enabledByDefault: false,
    description: N('Keep a seal number on cases and servers with a serial number. When one comes back, the app asks whether the seal is intact. What is inside is listed by the module Installed Parts.'),
    tables: ['Seals'],
    texts: { de },
} as const satisfies Module;
