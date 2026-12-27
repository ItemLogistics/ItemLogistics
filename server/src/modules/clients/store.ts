// The writes of the clients (#65 step 10f), as ClientService and ClientRepository of the .NET app made them. Each runs in a
// stock change (stock/change.ts), so that two people cannot give away the same number:
// - A number belongs to one client only, ignoring the case of every letter; a typed one comes before a template's.
// - Quick create, from the name fields of a checkout, reuses the client whose whole name is the same ignoring case, because
//   the same person can be stored as "Hans Peter" "Müller" or as "Hans" "Peter Müller". A new one gets a number only when
//   there is exactly one template to take it from.
// - Texts are trimmed; '' stays ''.
// The rows are written in stock/clients.ts.
import { all, type Db } from '../../db/db.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { INDEXED_MAX } from '../../lib/text-length.ts';
import { clientById, clientByNumber, clientRow, type ClientRow } from '../../stock/borrower.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { changeClient, insertClient, type ClientInput } from '../../stock/clients.ts';
import { CLIENT_NUMBER, isOn, numberTemplates, takeMany } from '../../stock/numbers.ts';
import { displayName } from '../dashboard/summary.ts';

/** Every client in the order of the list; equal names by Id. */
export const listClients = (db: Db): ClientRow[] =>
    all(db, 'SELECT * FROM "Clients" AS "c" ORDER BY "c"."LastName" NULLS FIRST, "c"."FirstName", "c"."Id"').map(clientRow);

const trimmed = (value: string | null): string | null => (value === null ? null : trimNet(value));
const tidy = (c: ClientInput, number: string | null): ClientInput => ({
    firstName: trimNet(c.firstName), lastName: trimmed(c.lastName), phone: trimmed(c.phone), email: trimmed(c.email), dateOfBirth: c.dateOfBirth,
    address: trimmed(c.address), notes: trimmed(c.notes), number,
});

/** What a new customer number is refused with when it is too long, or null. */
export const numberTooLong = ({ t }: Pick<StockChange, 't'>, number: string): string | null =>
    (number.length > INDEXED_MAX ? t('A customer number can have at most {0} characters.', INDEXED_MAX) : null);

/** The typed number, trimmed, or null for none; refused when another client than ownId has it, or when it is a new one and too long. */
function freeNumber({ db, t }: StockChange, typed: string | null, ownId: number | null): string | null {
    if (isBlank(typed)) return null;
    const number = trimNet(typed!);
    const owner = clientByNumber(db, number), tooLong = owner === null ? numberTooLong({ t }, number) : null;
    if (tooLong !== null) throw new Refused(tooLong);
    if (owner !== null && owner.id !== ownId) throw new Refused(t('The customer number {0} already belongs to {1}.', number, owner.displayName));
    return number;
}

export function createClient(change: StockChange, input: ClientInput & { readonly numberTemplateId: number | null }): ClientRow {
    const number = freeNumber(change, input.number, null) ?? takeMany(change, input.numberTemplateId, CLIENT_NUMBER, 1)[0] ?? null;
    return clientById(change.db, insertClient(change, tidy(input, number)))!;
}

/** false when there is no such client. */
export function updateClient(change: StockChange, id: number, input: ClientInput): boolean {
    if (clientById(change.db, id) === null) return false;
    const c = tidy(input, freeNumber(change, input.number, id));
    changeClient(change, id, c);
    return true;
}

/** A whole name cut at its first space; the last name null without one. The name is not blank. */
export function splitName(name: string): [first: string, last: string | null] {
    const whole = trimNet(name);
    const at = whole.indexOf(' ');
    return at === -1 ? [whole, null] : [whole.slice(0, at), whole.slice(at).replace(/^ +/, '')];
}

export function quickCreate(change: StockChange, name: string): ClientRow {
    const { db } = change;
    const [firstName, lastName] = splitName(name);
    const whole = displayName(firstName, lastName);
    const known = all(db, 'SELECT * FROM "Clients" ORDER BY "Id"').map(clientRow).find((c) => equalsIgnoreCase(c.displayName, whole));
    if (known !== undefined) return known;
    const templates = isOn(db) ? numberTemplates(db).filter((n) => n.kind === CLIENT_NUMBER) : [];
    const number = templates.length === 1 ? takeMany(change, templates[0]!.id, CLIENT_NUMBER, 1)[0] ?? null : null;
    const id = insertClient(change, { firstName, lastName, number, phone: null, email: null, dateOfBirth: null, address: null, notes: null });
    return clientById(db, id)!;
}
