// The ids of the rows that phase B (the allowed writes, lib/writes.mjs) works on. The rows are added by
// `seed-contract.mjs <data dir> writes` after phase A, with the server stopped, after the rows of the base seed, so the
// ids of the base seed and every answer of phase A stay as they were. Each write case has rows of its own (its items,
// and for a kit case the kit and its component items too), so that no write changes the input of another case: the
// values a case finds come from the seed. The few cases that need what an earlier one wrote say so (`after`, see
// lib/writes.mjs). The seed checks that every row gets the id listed here.

// The items get the ids from 5 on (the base seed has 1 to 4), in the order listed here; the seed adds them in id order.
let next = 5;
const ids = names => Object.fromEntries(names.map(name => [name, next++]));

// The kit checkouts of phase B, each of a site kit of its own (2 tape rolls and 1 helmet): two out to be checked in
// (with and without counting the tape rolls used), one checked in and waiting for reconciliation, one out to be marked
// lost, one out to be reconciled while it is still out.
const SITE = ['checkinCounted', 'checkinSkipped', 'reconcile', 'lost', 'reconcileOut'];

export const W = {
    item: ids([
        'bolts',      // consumable, 100: used through /api/inventory/consume
        'washers',    // consumable, 50: restocked
        'drill',      // reusable, 3: checked out
        'ladder',     // reusable, 2, one out on record ladder: checked in
        'multimeter', // reusable, 2, one out on record multimeter: marked lost
        'crate',      // reusable, 1, on the Workbench: moved to Shelf A
        'glue',       // consumable, 5, minimum 4: used while a webhook is on (used and low stock)
        'rope',       // consumable, 10: used while a webhook is on but the webhooks module is off
        'generator',  // reusable, 2: gets a maintenance schedule
        'saw',        // reusable, 1: sent out for maintenance
        'pump',       // reusable, 1, out for maintenance on visit pump: comes back
        'paint',      // consumable, 30: used through /api/v1
        'primer',     // consumable, 10: restocked through /api/v1
        'varnish',    // consumable, 3: more is used through /api/v1 than there is
        'reel',       // consumable, 12: "Scan several" to a person
        'laser',      // reusable, 2: "Scan several" to a person
        'box',        // reusable, 1, on the Workbench: "Scan several" onto Shelf A
        'clamp',      // reusable, 2, one out on record clamp: "Scan several" back
        'spool',      // consumable, 5: in the list of a discarded request id, so never booked
        'sealant',    // consumable, 8, with safety data sheet sds: the sheet is deleted
        'solvent',    // consumable, 4, no safety data sheet: one is looked up by name
        'marker',     // consumable, 6, linked to the product data metadata: the data is deleted
        'filter',     // consumable, 9, no cost yet: gets one
        'hose',       // consumable, 4, with cost hoseCost: changed
        'spacer',     // consumable, 7, no cost: an empty body saves a cost of 0
    ]),
    // The kits, each with component items of its own: service (4 gloves of 40 and 1 torch of 2) is checked out, short
    // (the same) is asked for more than there are torches, and one site kit per kit checkout (2 tape rolls of 20 and
    // 1 helmet of 2, the one helmet out with the checkout, the tape rolls already drawn).
    kit: {
        service: ids(['kit', 'gloves', 'torch']),
        short: ids(['kit', 'gloves', 'torch']),
        ...Object.fromEntries(SITE.map(name => [name, ids(['kit', 'tape', 'helmet'])])),
    },
    record: { ladder: 3, multimeter: 4, clamp: 5, usedClient: 11 },
    kitCheckout: Object.fromEntries(SITE.map((name, i) => [name, 2 + i])),
    // The checkout record of the helmet of each kit checkout
    kitRecord: Object.fromEntries(SITE.map((name, i) => [name, 6 + i])),
    client: { edit: 2, remove: 3, used: 4 },
    vendor: { service: 2, edit: 3, remove: 4, used: 5 },
    visit: { pump: 1 },
    cost: { hose: 3 },
    sds: { sealant: 2 },
    // cached: the base seed's product data of FIXTURES.barcode, only refreshed (with the network blocked)
    metadata: { cached: 1, marker: 2 },
    webhook: { remove: 2 },
    apiKey: { disable: 2, enable: 3, rotate: 4, remove: 5 },
    // The key of each of them: "inv_w", its name, filled up to the 47 characters of a real key
    apiKeyOf: name => `inv_w${name}`.padEnd(47, '0'),
    location: { shelf: 1, workbench: 2 },
    // "Scan several": the request ids of the lists booked in phase B, and one that is only asked about (and so saved as
    // discarded).
    scan: { person: 'contract-w-person', shelf: 'contract-w-shelf', back: 'contract-w-back', unknown: 'contract-w-unknown' },
    // A barcode that is not cached, so /api/barcode-lookup goes online (to the dead proxy of app.sh)
    barcodeMiss: '4000000000017',
    webhookSecret: 'contract-delivery-secret',
    newAdminPassword: 'Contract-Reset-77!',
};
