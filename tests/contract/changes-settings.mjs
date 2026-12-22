// The intended changes of the Settings page (#65 step 11), part of the list in changes.mjs, which holds the rules; those of the
// item handlers that were decided before step 11 stay there. Each pull request has a block of its own under its comment.

export default [
    // 11c-2: info, the update check
    {
        id: 'info-database-path',
        issue: 65,
        summary: 'The tab "App Info" shows the path of the database file that is open instead of a fixed one',
        level: 'must',
        step: 11,
        answers: {
            'fingerprints|settings-info|admin|de': { fingerprint: { body: 'cf5d630aaca8' } },
            'fingerprints|settings-info|admin|en': { fingerprint: { body: '54cdf7ce623d' } },
            // The same page in the direct run (run-direct.sh)
            'writes-settings-network|network-info|admin|en': { answer: { fingerprint: { body: '54cdf7ce623d' } } },
        },
        note: 'The .NET page wrote /usr/share/InventoryStore/inventory.db, whatever the data folder was. A contract run is a '
            + 'development app, so its file is inventory-dev.db.',
    },

    // 11d: account, users, the local reset

    // 11e-1: categories, tags

    // 11e-2: numbers, public view, locations

    // 11h: network

    // 11i: backup and restore

    // 11j-2: the switch
];
