// Phase B, the routes that go online for a value they do not have: a barcode that is not cached, a safety data sheet by
// name and the refresh of stored product data. app.sh sends the server's HTTP to a dead proxy, so every source fails and
// the records show what the server writes then. With a source that answers they would save its data: that path stays
// uncovered (`partial` in cases/unsafe-modules.mjs).
import { W } from '../lib/write-fixtures.mjs';

export default [
    { name: 'barcode-lookup-miss', method: 'GET', path: `/api/barcode-lookup?barcode=${W.barcodeMiss}`, identity: 'staff' },
    { name: 'sds-lookup', method: 'GET', path: `/api/sds/lookup?itemId=${W.item.solvent}&name=Acetone`, identity: 'manager' },
    { name: 'metadata-refresh', path: `/api/metadata/${W.metadata.cached}/refresh`, route: '/api/metadata/{id:int}/refresh', identity: 'manager' },
];
