// Phase L (#65 step 7c): the lookups with sources that answer. run.sh starts the app with the fake upstream of
// lib/upstream.mjs as its https proxy, on a copy of the data from before phase B, and runs only this area (PHASE_L_AREAS
// in lib/writes.mjs). Each source answers from fixtures/lookups/ (index.json: host, path and query), anything else gets
// 404; the record of each case keeps the requests the server sent (upstream, sorted). Every case has a barcode or
// chemical name of its own, so no case can be answered from what an earlier one saved.
import { A } from '../lib/api-fixtures.mjs';

const B = A.barcode;
// The ids answered are ProductMetadata's; since #65 step 7f a lookup also saves the misses (LookupCache, no id)
const barcode = (name, code) => ({ name, path: `/api/barcode-lookup?barcode=${code}`, identity: 'staff', idTable: 'ProductMetadata' });
// The ids answered are SafetyDataSheets'; since #65 step 7g a lookup also saves the sheet or the miss (LookupCache)
const sds = (name, itemId, chemical) => ({
    name, path: `/api/sds/lookup?itemId=${itemId}&name=${encodeURIComponent(chemical)}`, identity: 'manager', idTable: 'SafetyDataSheets',
});

export default [
    // Open Library finds the ISBN; the other two sources answer 404
    barcode('barcode-lookup-isbn', B.isbn),
    // UPC Item DB and Open Food Facts both find it (Open Library is asked for ISBNs only)
    barcode('barcode-lookup-upc', B.upc),
    // Already in the product data: answered from the database, no request
    barcode('barcode-lookup-stored', B.stored),
    // UPC Item DB sends a number as the title: that source is dropped; Open Food Facts finds it
    barcode('barcode-lookup-wrong-type', B.wrongType),
    // UPC Item DB has no item, Open Food Facts answers status 0
    barcode('barcode-lookup-off-status-0', B.offStatus0),
    // Both answer 404
    barcode('barcode-lookup-404', B.notFound),
    // The row's source finds it again: the row is updated
    {
        name: 'metadata-refresh-found', path: `/api/metadata/${A.metadata.refreshOnline}/refresh`, route: '/api/metadata/{id:int}/refresh',
        identity: 'manager',
    },
    // GHS and CAS found: the item's old sheet is replaced
    sds('sds-attach', A.item.sdsAttach, 'Acetone'),
    // A preview for an item not made yet: nothing written
    sds('sds-preview', 0, 'Ethanol'),
    // A CID, but neither GHS nor CAS data
    sds('sds-attach-cid-only', A.item.sdsCidOnly, 'Toluene'),
    // No CID: the suggestions of the autocomplete
    sds('sds-lookup-suggestions', A.item.sdsMiss, 'Pool Bleach'),
    // A found sheet (GHS and CAS) for an item that does not exist: the save fails on the foreign key (today a 500)
    sds('sds-attach-missing-item', 999, 'Methanol'),
    // A GHS answer over 64 KiB
    sds('sds-attach-large', A.item.sdsLarge, 'Benzene'),
];
