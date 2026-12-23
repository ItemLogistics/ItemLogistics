// Phase B, the routes that go online for a value they do not have: a barcode that is not cached, a safety data sheet by
// name and the refresh of stored product data. app.sh sends the server's HTTP to a dead proxy, so every source fails and
// the records show what the server writes then. With sources that answer, phase L records the same routes
// (writes/lookups-online.mjs). Since #65 step 7c each in German too, on rows of its own, a sheet for an item that does
// not exist, and the minimal API's 400 for a missing or unreadable query value, with the module on and off (the 400
// comes first). Those are statusOnly: in Development the 400 is a stack trace as text/plain. Since #65 step 7f the
// switches of the lookup services (all four on, as they are by default, so no later case finds a service off; a broken,
// an empty or a partial body writes nothing) and the Clear of the saved lookups, on the row the write fixtures add.
// Since #65 step 11 also the update check with its switch off, which is refused.
import { W } from '../lib/write-fixtures.mjs';
import { A } from '../lib/api-fixtures.mjs';

const binding = (name, path, moduleOff) => ({ name, path, identity: 'manager', statusOnly: true, ...(moduleOff ? { moduleOff } : {}) });

export default [
    { name: 'barcode-lookup-miss', path: `/api/barcode-lookup?barcode=${W.barcodeMiss}`, identity: 'staff' },
    { name: 'sds-lookup', path: `/api/sds/lookup?itemId=${W.item.solvent}&name=Acetone`, identity: 'manager' },
    { name: 'metadata-refresh', path: `/api/metadata/${W.metadata.cached}/refresh`, route: '/api/metadata/{id:int}/refresh', identity: 'manager' },
    { name: 'barcode-lookup-miss-de', path: `/api/barcode-lookup?barcode=${A.barcode.missDe}`, identity: 'staff', lang: 'de' },
    { name: 'sds-lookup-de', path: `/api/sds/lookup?itemId=${A.item.sdsDe}&name=Aceton`, identity: 'manager', lang: 'de' },
    {
        name: 'metadata-refresh-de', path: `/api/metadata/${A.metadata.refreshDe}/refresh`, route: '/api/metadata/{id:int}/refresh',
        identity: 'manager', lang: 'de',
    },
    { name: 'sds-lookup-missing-item', path: '/api/sds/lookup?itemId=999&name=Acetone', identity: 'manager' },
    binding('barcode-lookup-no-barcode', '/api/barcode-lookup'),
    binding('barcode-lookup-no-barcode-off', '/api/barcode-lookup', 'lookup'),
    binding('sds-lookup-no-item', '/api/sds/lookup?name=Acetone'),
    binding('sds-lookup-no-item-off', '/api/sds/lookup?name=Acetone', 'sds'),
    binding('sds-lookup-text-item', '/api/sds/lookup?itemId=abc&name=Acetone'),
    binding('sds-lookup-text-item-off', '/api/sds/lookup?itemId=abc&name=Acetone', 'sds'),
    { name: 'lookup-sources-save', path: '/api/lookup/sources', json: { openlibrary: true, upcitemdb: true, openfoodfacts: true, pubchem: true } },
    { name: 'lookup-sources-bad-body', path: '/api/lookup/sources', text: '{"openlibrary": true' },
    { name: 'lookup-sources-empty-body', path: '/api/lookup/sources', json: {} },
    { name: 'lookup-sources-partial-body', path: '/api/lookup/sources', json: { openlibrary: false } },
    { name: 'lookup-cache-clear', path: '/api/lookup/cache/clear' },
    ...['en', 'de'].map(lang => ({
        name: `updates-check-off-${lang}`, path: '/api/updates/check', identity: 'staff', lang, setting: { 'privacy.updates': 'false' },
    })),
];
