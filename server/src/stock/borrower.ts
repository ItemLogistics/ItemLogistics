// Who takes a piece and for which job (#65 step 10, read only): a client by Id or by the number that can be scanned like a
// SKU (ClientRepository), the name typed at a checkout and the job number, with the rules of the .NET app.
import { all, get, int, type Db, type Row } from '../db/sqlite.ts';
import { equalsIgnoreCase, isBlank, trimNet } from '../lib/dotnet-case.ts';
import { displayName } from '../modules/dashboard/summary.ts';
import { dateOnly, textOrNull } from './dto.ts';
import { int32 } from './items.ts';

/** A row of Clients with the name the app shows. The times are the stored texts. */
export interface ClientRow {
    readonly id: number;
    readonly number: string | null;
    readonly firstName: string;
    readonly lastName: string | null;
    readonly phone: string | null;
    readonly email: string | null;
    /** yyyy-MM-dd */
    readonly dateOfBirth: string | null;
    readonly address: string | null;
    readonly notes: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly displayName: string;
}

/** A client from a row with every column of Clients. */
export function clientRow(r: Row): ClientRow {
    const firstName = String(r['FirstName']), lastName = textOrNull(r['LastName']);
    return {
        id: int32(r['Id'], 'Id'), number: textOrNull(r['Number']), firstName, lastName, phone: textOrNull(r['Phone']),
        email: textOrNull(r['Email']), dateOfBirth: dateOnly(r['DateOfBirth']), address: textOrNull(r['Address']), notes: textOrNull(r['Notes']),
        createdAt: String(r['CreatedAt']), updatedAt: String(r['UpdatedAt']), displayName: displayName(firstName, lastName),
    };
}

export function clientById(db: Db, id: number): ClientRow | null {
    const r = get(db, 'SELECT * FROM "Clients" WHERE "Id" = ?', int(id));
    return r === undefined ? null : clientRow(r);
}

const NUMBERS = 'SELECT "c"."Id", "c"."Number" FROM "Clients" AS "c" WHERE';
const NOT_ASCII = /[^\x00-\x7f]/;
/** SQLite refuses a LIKE pattern over 50,000 bytes. */
const PATTERN = 1000;

/**
 * The client with this number, without the spaces around the text. SQLite ignores the case only for the letters A to Z,
 * so for a number of ASCII characters it finds the client by the index (no other character has one of ASCII as its upper
 * case). For any other it gives those that differ from the text at most in the characters beyond ASCII, and the numbers
 * are compared here. Of two equal numbers the first of the index is found, as in the .NET app: by NOCASE, then by Id.
 */
export function clientByNumber(db: Db, text: string): ClientRow | null {
    const number = trimNet(text);
    const candidates = NOT_ASCII.test(number)
        ? all(db, `${NUMBERS} lower("c"."Number") LIKE lower(?) ESCAPE '\\' ORDER BY "c"."Number" COLLATE NOCASE, "c"."Id"`, likePattern(number))
        : all(db, `${NUMBERS} "c"."Number" = ? COLLATE NOCASE ORDER BY "c"."Id"`, number);
    const found = candidates.find((r) => equalsIgnoreCase(String(r['Number']), number));
    return found === undefined ? null : clientById(db, int32(found['Id'], 'Id'));
}

/** A LIKE pattern for the number, any character in the place of one beyond ASCII. */
function likePattern(number: string): string {
    const start = Array.from(number).slice(0, PATTERN);
    const pattern = start.map((ch) => (NOT_ASCII.test(ch) ? '_' : /[%_\\]/.test(ch) ? `\\${ch}` : ch)).join('');
    return start.length < number.length ? `${pattern}%` : pattern;
}

export interface Borrower {
    readonly clientId: number | null;
    readonly name: string;
}

/**
 * Who a checkout is for. A customer number scanned into the name field stands for its client, also when the button was
 * pressed before the page had looked it up. A client that was chosen stays, with the name as it was sent.
 */
export function findBorrower(db: Db, clientId: number | null, name: string | null): Borrower {
    const client = clientId === null && !isBlank(name) ? clientByNumber(db, name!) : null;
    return client === null ? { clientId, name: name ?? '' } : { clientId: client.id, name: client.displayName };
}

export const JOB_NUMBER_LENGTH = 50;

/** A job number is the team's own text: tidied, never refused. A character the cut would halve becomes U+FFFD, as .NET stored it. */
export function jobNumber(entry: string | null | undefined): string | null {
    const trimmed = trimNet(entry ?? '');
    return trimmed === '' ? null : trimmed.slice(0, JOB_NUMBER_LENGTH).toWellFormed();
}

/** The end of a log line of a booking for a job. */
export const jobSuffix = (job: string | null): string => (job === null ? '' : ` (job ${job})`);
