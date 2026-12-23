// The Vendors table as the .NET app's VendorRepository read and wrote it through EF (#65 step 7e), with EF's SQL where
// the order or a match depends on it, so the rows come back in the same order:
// - The list and the search order by Name (binary); ties as SQLite's sorter leaves them.
// - The search lowers the columns with SQLite's lower() (ASCII only) and finds the query, lowered as .NET's ToLower
//   does (lib/dotnet-case.ts), with instr(); Phone is not lowered.
// - A quick create reuses the first vendor whose lower(Name) equals the lowered name, in the table's order (EF's
//   FirstOrDefault without ORDER BY).
// Dates are written as EF writes a DateTime (efDate) and answered as the API writes one (apiDate).
//
// A delete also unlinks the vendor's maintenance visits (VendorId set NULL). The database did that (ON DELETE SET NULL),
// but Node's connections have foreign keys off (db/sqlite.ts), so it is written here, in the same BEGIN IMMEDIATE. That
// makes Node a second writer of MaintenanceVisits, a table of the stock group, for this one column: the exception of
// #65 decision 30, listed in tests/scripts/stock-writes-node-allowed.json. No counter is touched.
import { all, efDate, get, int, type Db, type Row } from '../../../db/sqlite.ts';
import { apiDate } from '../../../lib/answers.ts';
import type { Json } from '../../../lib/dotnet-json.ts';
import { toLowerNet } from '../../../lib/dotnet-case.ts';

const COLUMNS = '"v"."Id", "v"."Address", "v"."CreatedAt", "v"."Email", "v"."Name", "v"."Notes", "v"."Phone", "v"."UpdatedAt"';

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** A vendor as VendorDto: id, name, phone, email, address, notes, createdAt, updatedAt. */
export function vendorJson(r: Row): Json {
    return {
        id: Number(r['Id']), name: String(r['Name']), phone: text(r['Phone']), email: text(r['Email']), address: text(r['Address']),
        notes: text(r['Notes']), createdAt: apiDate(r['CreatedAt']), updatedAt: apiDate(r['UpdatedAt']),
    };
}

export const listVendors = (db: Db): Row[] => all(db, `SELECT ${COLUMNS} FROM "Vendors" AS "v" ORDER BY "v"."Name"`);

/** The vendors whose name or email (ASCII-lowered) or phone holds the query lowered. */
export function searchVendors(db: Db, query: string): Row[] {
    return all(db, `SELECT ${COLUMNS} FROM "Vendors" AS "v"
        WHERE instr(lower("v"."Name"), ?1) > 0 OR ("v"."Phone" IS NOT NULL AND instr("v"."Phone", ?1) > 0)
            OR ("v"."Email" IS NOT NULL AND instr(lower("v"."Email"), ?1) > 0)
        ORDER BY "v"."Name"`, toLowerNet(query));
}

export const vendorById = (db: Db, id: number): Row | undefined => get(db, `SELECT ${COLUMNS} FROM "Vendors" AS "v" WHERE "v"."Id" = ? LIMIT 1`, int(id));

/** The first vendor whose lower(Name) is the name lowered. */
export const vendorByName = (db: Db, name: string): Row | undefined =>
    get(db, `SELECT ${COLUMNS} FROM "Vendors" AS "v" WHERE lower("v"."Name") = ? LIMIT 1`, toLowerNet(name));

export interface VendorFields {
    readonly name: string;
    readonly phone: string | null;
    readonly email: string | null;
    readonly address: string | null;
    readonly notes: string | null;
}

/** Inserts a vendor as EF did; the new row as it is read back. */
export function insertVendor(db: Db, v: VendorFields, now: Date): Row {
    const at = efDate(now);
    const id = db.prepare('INSERT INTO "Vendors" ("Address", "CreatedAt", "Email", "Name", "Notes", "Phone", "UpdatedAt") VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(v.address, at, v.email, v.name, v.notes, v.phone, at).lastInsertRowid;
    return vendorById(db, Number(id))!;
}

/** Writes every field and UpdatedAt of a vendor (EF's Update marks them all); false when there is no such vendor. */
export function updateVendor(db: Db, id: number, v: VendorFields, now: Date): boolean {
    const changed = db.prepare('UPDATE "Vendors" SET "Address" = ?, "Email" = ?, "Name" = ?, "Notes" = ?, "Phone" = ?, "UpdatedAt" = ? WHERE "Id" = ?')
        .run(v.address, v.email, v.name, v.notes, v.phone, efDate(now), int(id)).changes;
    return Number(changed) > 0;
}

/** Deletes a vendor and, only when it was there, unlinks its visits, as ON DELETE SET NULL did. */
export function deleteVendor(db: Db, id: number): void {
    const removed = Number(db.prepare('DELETE FROM "Vendors" WHERE "Id" = ?').run(int(id)).changes);
    if (removed > 0) db.prepare('UPDATE "MaintenanceVisits" SET "VendorId" = NULL WHERE "VendorId" = ?').run(int(id));
}
