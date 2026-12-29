// What the reads and the answers of the bookings say about parts in machines (#11, read only): the machine of a record and where
// it is (installed), what is in a machine (inside), and the machines of a client. There is nothing of it in an answer while
// nothing is installed. A machine has asks when parts that go into it now need the answer whether they stay or come back.
import type { Db } from '../db/db.ts';
import type { Json } from '../lib/dotnet-json.ts';
import type { RecordRow } from './dto.ts';
import {
    clientMachineById, comesBack, filledWith, installedRecords, machinesOfClient, needsAnswer, partCount, partsIn, pieceNeedsAnswer, stays, whereIs, type ClientMachine, type MachineRef, type Part, type Where, type Whereabouts,
} from './machines.ts';
import { locationIn, placesAbove, type Above } from './place-tree.ts';
import type { Installed } from './where-text.ts';

/** A machine and where it is; stored: how the record names it, for one that is gone. */
export function machineAt(ref: MachineRef, stored: string, at: Whereabouts, above: Above): Omit<Installed, 'stays'> {
    const [machine, ...around] = at.chain;
    return {
        ...(ref.kind === 'client' ? { clientMachineId: ref.id } : { unitId: ref.id }),
        ...(machine === undefined || machine.itemId === null ? {} : { itemId: machine.itemId }),
        machine: machine?.text ?? stored, in: around.map((m) => m.text), state: at.state,
        ...(at.holder === null ? {} : { holder: at.holder }), ...(at.client === null ? {} : { client: { ...at.client } }),
        ...(at.location === null ? {} : { location: at.location, ...locationIn(above, at.location) }), ...(at.order === undefined ? {} : { order: { ...at.order } }),
    };
}

/** installed beside a record or a piece in an answer; of a record that is about no machine, no member. */
export function installedJson(record: RecordRow, where: Where, above: Above): { installed: Installed } | Record<string, never> {
    const ref = record.installedIn;
    if (ref === null) return {};
    const at = where(ref);
    return { installed: { ...machineAt(ref, record.checkedOutBy, at, above), stays: stays(record, at), ...(!record.isLost && comesBack(record, at) ? { comesBack: true } : {}) } };
}

/** The same for the one record a booking answers with. */
export const bookedInstalled = (db: Db, record: RecordRow): ReturnType<typeof installedJson> =>
    (record.installedIn === null ? {} : installedJson(record, (ref) => whereIs(db, ref), placesAbove(db)));

/** installed of those of these numbered pieces that are in a machine, by their Id. */
export function installedPieces(db: Db, units: readonly number[], where: Where, above: Above): Map<number, ReturnType<typeof installedJson>> {
    return new Map(installedRecords(db, units).map((record) => [record.unit!.id, installedJson(record, where, above)]));
}

/** What is in a machine: a row can stand for several records, so it names none, and nothing is booked from it. */
export const insideJson = (parts: readonly Part[]): Json[] => parts.map((part) => ({
    itemId: part.itemId, name: part.name, ...(part.unit === null ? {} : { serialNumber: part.unit.serialNumber, unitId: part.unit.id }), quantity: part.quantity,
    ...(part.lost ? { lost: true } : {}), ...(part.comesBack ? { comesBack: true } : {}), ...(part.parts.length === 0 ? {} : { inside: insideJson(part.parts) }),
}));

/** asks beside machines in an answer (needsAnswer). */
function asksJson(db: Db, where: Where): (ref: MachineRef) => { readonly asks?: true } {
    const asks = needsAnswer(db, where);
    return (ref) => (asks(ref) ? { asks: true } : {});
}

/** The same beside numbered pieces, by their open records. */
export function pieceAsksJson(db: Db, where: Where): (record: RecordRow | null, inCheck: boolean) => { readonly asks?: true } {
    const asks = pieceNeedsAnswer(db, where);
    return (record, inCheck) => (asks(record, inCheck) ? { asks: true } : {});
}

export const machineJson = (db: Db, { ref, name, number, client }: ClientMachine): { readonly [name: string]: Json } =>
    ({ id: ref.id, name, number, client: client === null ? null : { ...client }, ...asksJson(db, (at) => whereIs(db, at))(ref) });

/** The machines of clients a scanned number stands for, each with the number of its parts. */
export const scannedMachines = (db: Db, machines: readonly ClientMachine[]): Json[] => machines.map((machine) => ({ ...machineJson(db, machine), parts: partCount(db, machine.ref) }));

const withInside = (db: Db, machine: ClientMachine): Json => ({ ...machineJson(db, machine), inside: insideJson(partsIn(db, machine.ref)) });

/** A client's machine with what is in it; null: it is gone. */
export function clientMachineStatus(db: Db, id: number): Json {
    const machine = clientMachineById(db, id);
    return machine === null ? null : withInside(db, machine);
}

/** The machines of a client, and the numbered pieces of the inventory that are out to them now with parts inside. */
export const clientMachinesStatus = (db: Db, clientId: number): Json => ({
    client: machinesOfClient(db, clientId).map((machine) => withInside(db, machine)),
    lent: filledWith(db, clientId).map(({ ref, itemId, name, number }) => ({ unitId: ref.id, itemId, name, serialNumber: number, inside: insideJson(partsIn(db, ref)) })),
});
