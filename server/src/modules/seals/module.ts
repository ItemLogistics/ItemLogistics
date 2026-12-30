import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** Seals on cases and servers (#460). The rules are in stock/seal-rules.ts */
export const seals = {
    key: 'seals', name: N('Seals'), icon: 'bi-shield-lock', enabledByDefault: false,
    description: N('Keep a seal number on cases and servers with a serial number. When one comes back, the app asks whether the seal is intact. What is inside is listed by the module Installed Parts.'),
    form: {
        note: {
            type: 'text', key: 'module.seals.note', label: N('Note on the label'), default: '', max: 60,
            hint: N('It is printed on seal labels that are at least 22 mm high, but a very small QR label has no room for it. If the field is empty, it says "When broken, check it. Never re-seal."'),
        },
    },
    tables: ['Seals'],
    texts: { de },
} as const satisfies Module;
