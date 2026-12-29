// The rows of the clients (#65 step 10f), written only in a stock change, as a client belongs to checkouts and its number is
// given away like an item's. What may be written is checked before (modules/clients/store.ts).
import { get, insert, int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { refuseFilled } from './install.ts';
import { filledWith, machinesOfClient } from './machines.ts';
import { dropLeftServices } from './services.ts';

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
    return insert(change.db, `INSERT INTO "Clients" ("Address", "CreatedAt", "DateOfBirth", "Email", "FirstName", "LastName", "Notes", "Number",
        "Phone", "UpdatedAt") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        c.address, change.at, c.dateOfBirth, c.email, c.firstName, c.lastName, c.notes, c.number, c.phone, change.at);
}

export function changeClient(change: StockChange, id: number, c: ClientInput): void {
    run(change.db, `UPDATE "Clients" SET "Address" = ?, "DateOfBirth" = ?, "Email" = ?, "FirstName" = ?, "LastName" = ?, "Notes" = ?, "Number" = ?,
        "Phone" = ?, "UpdatedAt" = ? WHERE "Id" = ?`, c.address, c.dateOfBirth, c.email, c.firstName, c.lastName, c.notes, c.number, c.phone, change.at, int(id));
}

/**
 * Deletes a client; one that is not there is left alone, too. Its checkouts keep the name as text and no longer point to it
 * (#87); kit checkouts, movements and prepared orders (#454) keep the Id, as before, and so does an old answer that a part comes back from it. Its machines
 * (#11) go with it, and what was once installed in one keeps the text of it. What was agreed with it (#461) goes too, also while that module
 * is off, and a checkout keeps the Id of it, which leads nowhere then. Refused while something is in one of them, or in a machine of the inventory that is out to the client.
 */
export function deleteClient(change: StockChange, id: number): void {
    const { db, t } = change;
    if (get(db, 'SELECT 1 FROM "Clients" WHERE "Id" = ?', int(id)) === undefined) return;
    for (const { ref } of machinesOfClient(db, id)) refuseFilled(change, ref);
    const lent = filledWith(db, id)[0];
    if (lent !== undefined) throw new Refused(t('This client cannot be deleted: {0} is on loan to the client and has parts inside. Check it in first.', lent.text));
    run(db, 'UPDATE "CheckoutRecords" SET "InstalledInClientMachineId" = NULL WHERE "InstalledInClientMachineId" IN (SELECT "Id" FROM "ClientMachines" WHERE "ClientId" = ?)', int(id));
    run(db, 'DELETE FROM "ClientMachines" WHERE "ClientId" = ?', int(id));
    run(db, 'DELETE FROM "ClientServices" WHERE "ClientId" = ?', int(id));
    run(db, 'DELETE FROM "Clients" WHERE "Id" = ?', int(id));
    dropLeftServices(change);
    run(db, 'UPDATE "CheckoutRecords" SET "ClientId" = NULL WHERE "ClientId" = ?', int(id));
}
