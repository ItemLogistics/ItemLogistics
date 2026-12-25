// The machines of clients that are not in the inventory (#11, ClientMachines): entered, changed and deleted. They are no stock, so
// there is no push and no webhook. What is in one, and where it is, is read in machines.ts. The same number may belong to an own
// piece or to another client's machine; a scan then offers each of them.
import { insert, int, run } from '../db/sqlite.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { clientById, type ClientRow } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { codeForms } from './code-forms.ts';
import { refuseFilled } from './install.ts';
import { answersIn, answersOf, clientMachineById, machinesOfClient, type ClientMachine } from './machines.ts';
import { endAnswer } from './record-rows.ts';
import { serialText } from './unit-edit.ts';
import { serialKey } from './units.ts';

const N = (text: string): string => text;
/** What the activity log calls a change of a client's machine, translated where it is shown. */
const MACHINE_LOG = { added: N('MachineAdded'), changed: N('MachineChanged'), deleted: N('MachineDeleted') };

export interface MachineInput {
    readonly clientId: number;
    readonly name: string | null;
    readonly number: string | null;
}

// The line is about the machine, unlike those of StockChange.log, which are about an item
function log(change: StockChange, action: string, id: number, details: string): void {
    run(change.db, `INSERT INTO "ActivityLogs" ("UserId", "Username", "Action", "EntityType", "EntityId", "Details", "Timestamp")
        VALUES (?, ?, ?, 'ClientMachine', ?, ?, ?)`, change.actor.id === null ? null : int(change.actor.id), change.actor.username, action, int(id), details, change.at);
}

/** What a machine gets, tidied; refused without a name or a number, and when the client has another one with this number. except: the machine itself. */
function checked(change: StockChange, { clientId, name, number }: MachineInput, except: number | null): { client: ClientRow; name: string; number: string } {
    const { db, t } = change;
    if (isBlank(name)) throw new Refused(t('Enter a name for the machine.'));
    const serial = serialText(change, number, t('Enter or scan the number of the machine.')), client = clientById(db, clientId);
    if (client === null) throw new Refused(t('Client not found.'));
    // In either form of a UPC-A, as a scan finds both
    const keys = codeForms(serial).map(serialKey);
    const same = machinesOfClient(db, clientId).find((other) => other.ref.id !== except && keys.includes(serialKey(other.number)));
    if (same !== undefined) throw new Refused(t('{0} already has a machine with the number {1}.', client.displayName, same.number));
    return { client, name: trimNet(name!), number: serial };
}

function machineOr({ db, t }: StockChange, id: number): ClientMachine {
    const machine = clientMachineById(db, id);
    if (machine === null) throw new Refused(t('This machine no longer exists.'));
    return machine;
}

const ofClient = (client: string | undefined): string => `of '${client ?? 'none'}'`;

export function addClientMachine(change: StockChange, input: MachineInput): ClientMachine {
    const { client, name, number } = checked(change, input, null);
    const id = insert(change.db, 'INSERT INTO "ClientMachines" ("ClientId", "Name", "Number", "NumberKey", "CreatedAt") VALUES (?, ?, ?, ?, ?)',
        int(client.id), name, number, serialKey(number), change.at);
    const machine = machineOr(change, id);
    log(change, MACHINE_LOG.added, id, `Added machine '${machine.text}' ${ofClient(client.displayName)}`);
    return machine;
}

/**
 * Another name, number or client. Its parts stay in it, so they are with that client from now on. Nobody books them, so what is said of
 * them stays the same: an answer that counts goes along to the new client, at any depth. One that was over, as the machine came to another
 * client than the one it was given for, ends for good, or it would count again once that one gets the machine.
 */
export function changeClientMachine(change: StockChange, id: number, input: MachineInput): ClientMachine {
    const before = machineOr(change, id), { client, name, number } = checked(change, input, id);
    if (before.name === name && before.number === number && before.client?.id === client.id) return before;
    const answers = before.client?.id === client.id ? [] : answersIn(change.db, before.ref);
    const along = new Set(answers.length === 0 ? [] : answersOf(change.db, before).map((record) => record.id));
    run(change.db, 'UPDATE "ClientMachines" SET "ClientId" = ?, "Name" = ?, "Number" = ?, "NumberKey" = ? WHERE "Id" = ?',
        int(client.id), name, number, serialKey(number), int(id));
    for (const { id: record, installedFor } of answers) {
        if (along.has(record)) run(change.db, 'UPDATE "CheckoutRecords" SET "InstalledForClientId" = ? WHERE "Id" = ?', int(client.id), int(record));
        else if (installedFor !== null) endAnswer(change, record);
    }
    const machine = machineOr(change, id);
    log(change, MACHINE_LOG.changed, id, `Changed machine '${before.text}' ${ofClient(before.client?.name)} to '${machine.text}' ${ofClient(client.displayName)}`);
    return machine;
}

/** Refused while something is in it. What was once installed in it keeps the text that names it. */
export function deleteClientMachine(change: StockChange, id: number): void {
    const { ref, text, client } = machineOr(change, id);
    refuseFilled(change, ref);
    // Foreign keys are off on Node's connections
    run(change.db, 'UPDATE "CheckoutRecords" SET "InstalledInClientMachineId" = NULL WHERE "InstalledInClientMachineId" = ?', int(id));
    run(change.db, 'DELETE FROM "ClientMachines" WHERE "Id" = ?', int(id));
    log(change, MACHINE_LOG.deleted, id, `Deleted machine '${text}' ${ofClient(client?.name)}`);
}
