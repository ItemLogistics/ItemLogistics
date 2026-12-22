// The rows of the clients (#65 step 10f), written only in a stock change, as a client belongs to checkouts and its number is
// given away like an item's. What may be written is checked before (modules/clients/store.ts).
import { int, run } from '../db/sqlite.ts';
import type { StockChange } from './change.ts';

/** The fields of a client as they are stored; dateOfBirth yyyy-MM-dd. */
export interface ClientInput {
    readonly firstName: string;
    readonly lastName: string | null;
    readonly phone: string | null;
    readonly email: string | null;
    readonly dateOfBirth: string | null;
    readonly address: string | null;
    readonly notes: string | null;
    readonly number: string | null;
}

/** Adds a client and returns its Id. */
export function insertClient(change: StockChange, c: ClientInput): number {
    return Number(change.db.prepare(`INSERT INTO "Clients" ("Address", "CreatedAt", "DateOfBirth", "Email", "FirstName", "LastName", "Notes", "Number",
        "Phone", "UpdatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.address, change.at, c.dateOfBirth, c.email, c.firstName, c.lastName, c.notes, c.number, c.phone, change.at).lastInsertRowid);
}

export function changeClient(change: StockChange, id: number, c: ClientInput): void {
    run(change.db, `UPDATE "Clients" SET "Address" = ?, "DateOfBirth" = ?, "Email" = ?, "FirstName" = ?, "LastName" = ?, "Notes" = ?, "Number" = ?,
        "Phone" = ?, "UpdatedAt" = ? WHERE "Id" = ?`, c.address, c.dateOfBirth, c.email, c.firstName, c.lastName, c.notes, c.number, c.phone, change.at, int(id));
}

/**
 * Deletes a client; one that is not there is left alone, too. Its checkouts keep the name as text and no longer point to it
 * (#87); kit checkouts and movements keep the Id, as before.
 */
export function deleteClient(change: StockChange, id: number): void {
    if (run(change.db, 'DELETE FROM "Clients" WHERE "Id" = ?', int(id)) === 0) return;
    run(change.db, 'UPDATE "CheckoutRecords" SET "ClientId" = NULL WHERE "ClientId" = ?', int(id));
}
