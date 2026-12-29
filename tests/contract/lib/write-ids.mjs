// Relative ids for phase B (lib/writes.mjs), so that the record of a write case does not depend on how many rows the
// cases before it, or the sign-ins of the run, added:
//   - a row a case adds is recorded as <new:Table:n>: n counts from the highest id the table had right before the case
//     (the id counter of SQLite included, so a row added and deleted before still counts), so the first row a case adds
//     to a table is <new:Table:1>
//   - a row an earlier case of the run added is recorded as <case:Table:n>, with the name of that case; only the cases
//     that name it in `after` may meet such a row (lib/writes.mjs)
//   - every other id is one the seed gave and stays as it is
// The same holds for the columns that point to a row (foreign keys, by the name rules below) and for the ids in the
// answer body. A case may name a row of an earlier case the same way (<case:Table:n>), in its path, a value of its form or
// a value of its json; resolve() puts in the id, resolveJson() as a number.

// Columns whose name does not tell the table they point to
const POINTS_TO = {
    KitItemId: 'InventoryItems', ComponentItemId: 'InventoryItems', ConsumableItemId: 'InventoryItems',
    SelectedMetadataId: 'ProductMetadata', CreatedByUserId: 'Users',
    CategoryId: 'Categories', UnitId: 'ItemUnits', RecordId: 'CheckoutRecords', ParentId: 'Locations',
    OrderId: 'PreparedOrders', ServiceId: 'ClientServices', SoftwareId: 'SoftwareEntries', InstalledInUnitId: 'ItemUnits', InstalledInClientMachineId: 'ClientMachines', InstalledForClientId: 'Clients',
};
// Tables that log what a case did: their rows are never the subject of an answer's "id". Notifications holds the
// messages a change queued (#65 step 6).
const LOG_TABLES = new Set(['ActivityLogs', 'StockMovements', 'Notifications']);
const LABEL = /<([a-z0-9-]+):([A-Za-z]+):(\d+)>/g;

const last = v => (Array.isArray(v) ? v[1] : v);

// pointsTo(column, row, tables): the table a column (PascalCase, as in the database) of a row points to, or null.
// "XxxId" points to the table "Xxxs" when there is one; ActivityLogs.EntityId to the table of its EntityType.
export function pointsTo(column, row, tables) {
    if (column === 'EntityId') return tables.has(`${last(row.EntityType)}s`) ? `${last(row.EntityType)}s` : null;
    if (POINTS_TO[column]) return POINTS_TO[column];
    const m = column.match(/^(.+)Id$/);
    return m && tables.has(`${m[1]}s`) ? `${m[1]}s` : null;
}

// newIds(before, diff): { table: Map(id -> n) } for the rows the raw diff (db-rows.mjs diffRows) adds, n counted from
// the highest id of the table in the readRows result `before` (rows and counter).
export function newIds(before, diff) {
    const out = {};
    for (const [table, { added }] of Object.entries(diff)) {
        const base = Math.max(before.top[table] ?? 0, before.sequence[table] ?? 0);
        const ids = new Map();
        for (const row of added ?? []) if (Number.isInteger(row.Id) && row.Id > base) ids.set(row.Id, row.Id - base);
        if (ids.size) out[table] = ids;
    }
    return out;
}

// answerTable(diff): the table an answer's "id" stands for when the case does not say (idTable): the one table, other
// than the logs, that the case added rows to; null when there is none or more than one.
export function answerTable(diff) {
    const tables = Object.entries(diff).filter(([t, d]) => d.added && !LOG_TABLES.has(t)).map(([t]) => t);
    return tables.length === 1 ? tables[0] : null;
}

// The ids of one run of phase B: the rows the cases before added, by case.
export class RunIds {
    made = new Map();   // table -> Map(id -> "<case:Table:n>")
    labels = new Map(); // "<case:Table:n>" -> id

    // labeler(fresh): label(table, value) for one case, with fresh = newIds(...) of that case
    labeler(fresh) {
        return (table, value) => {
            if (!Number.isInteger(value) || !table) return value;
            const n = fresh[table]?.get(value);
            if (n !== undefined) return `<new:${table}:${n}>`;
            return this.made.get(table)?.get(value) ?? value;
        };
    }

    // remember(name, fresh): the rows case `name` added, for the cases after it
    remember(name, fresh) {
        for (const [table, ids] of Object.entries(fresh)) {
            if (!this.made.has(table)) this.made.set(table, new Map());
            for (const [id, n] of ids) {
                const label = `<${name}:${table}:${n}>`;
                this.made.get(table).set(id, label);
                this.labels.set(label, id);
            }
        }
    }

    // resolve(text): the text with every <case:Table:n> replaced by the id of that row. Throws for a row no case added.
    resolve(text) {
        return text.replace(LABEL, label => {
            if (!this.labels.has(label)) throw new Error(`${label}: no case before added this row`);
            return String(this.labels.get(label));
        });
    }

    // resolveJson(json): the body with each value that is such a label as the id, a number; anything else as it is
    resolveJson(json) {
        if (json === null || typeof json !== 'object' || Array.isArray(json)) return json;
        return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, typeof v === 'string' && /^<[a-z0-9-]+:[A-Za-z]+:\d+>$/.test(v) ? Number(this.resolve(v)) : v]));
    }
}

// labelCases(text): the cases a text names in labels <case:Table:n>
export const labelCases = text => [...String(text).matchAll(LABEL)].map(m => m[1]);

// The ids of items inside the JSON text of a queued message (Notifications.Payload, #65 step 6), as .NET writes them:
// "item":{"id":n, "kit":{"id":n (a kit is an item too) and "itemId":n. Only the numbers change, the rest of the text
// stays byte for byte (.NET's escapes included): a label becomes a JSON string.
const PAYLOAD_IDS = /("(?:item|kit)":\{"id":|"itemId":)(\d+)/g;
export function relabelPayload(text, label) {
    if (typeof text !== 'string') return text;
    return text.replace(PAYLOAD_IDS, (all, key, id) => {
        const to = label('InventoryItems', Number(id));
        return typeof to === 'string' ? `${key}${JSON.stringify(to)}` : all;
    });
}

// relabelDiff(diff, label, tables): a (masked) diff with the ids of every row and of every column that points to a row
// replaced by label(table, id), and the item ids inside a queued message (relabelPayload). In a changed row each
// [before, after] pair is relabeled as a pair.
export function relabelDiff(diff, label, tables) {
    const one = (table, row, column, v) => table === 'Notifications' && column === 'Payload' ? relabelPayload(v, label)
        : label(column === 'Id' ? table : pointsTo(column, row, tables), v);
    const value = (table, row, column, v) => (Array.isArray(v) ? v.map(x => one(table, row, column, x)) : one(table, row, column, v));
    const rows = (table, list) => list.map(row => Object.fromEntries(Object.entries(row).map(([c, v]) => [c, value(table, row, c, v)])));
    const out = {};
    for (const [table, parts] of Object.entries(diff))
        out[table] = Object.fromEntries(Object.entries(parts).map(([part, list]) => [part, rows(table, list)]));
    return out;
}

// relabelAnswer(answer, label, tables, idTable): an answer digest with the ids of its JSON body relabeled: a field "id"
// as a row of idTable, a field "xxxId" as a row of the table it points to (as pointsTo, camelCase).
export function relabelAnswer(answer, label, tables, idTable) {
    const walk = v => {
        if (Array.isArray(v)) return v.map(walk);
        if (v === null || typeof v !== 'object') return v;
        return Object.fromEntries(Object.entries(v).map(([key, x]) => {
            if (key === 'id') return [key, label(idTable, x)];
            if (/^[a-z]\w*Id$/.test(key)) return [key, label(pointsTo(key[0].toUpperCase() + key.slice(1), {}, tables), x)];
            return [key, walk(x)];
        }));
    };
    return answer.body !== null && typeof answer.body === 'object' ? { ...answer, body: walk(answer.body) } : answer;
}
