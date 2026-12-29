// The names behind the numbers of the audit history (#236) as they are today, for its report: who an account or a client is, and the
// page a thing has while it exists. Read inside the transaction of the report, each once. Only numbers of this database are asked
// for: those of an entry taken over from other data mean other things (read.ts).
import { firstAdmin } from '../../activity/recent.ts';
import { get, ident, int, scalar, type Db } from '../../db/db.ts';
import { NAMES, OWN_TABLE } from '../../audit/things.ts';
import { labelOf } from '../../stock/software-label.ts';
import { displayName } from '../dashboard/summary.ts';
import type { ModuleMap } from '../registry.ts';
import type { PageTexts } from '../../pages/texts.ts';

/** Where a thing is shown, and the module without which it is not. */
const PAGES: Readonly<Record<string, readonly [href: (id: number) => string, module?: string]>> = {
    InventoryItem: [(id) => `/Inventory?open=${id}`],
    Client: [(id) => `/Clients?open=${id}`],
    ClientService: [(id) => `/Services?open=${id}`, 'services'],
    Software: [(id) => `/Software?open=${id}`, 'software'],
    Location: [() => '/Settings?tab=locations'],
    Category: [() => '/Settings?tab=categories'],
    Tag: [() => '/Settings?tab=tags'],
    Condition: [() => '/Settings?tab=conditions'],
    NumberTemplate: [() => '/Settings?tab=numbers', 'numbers'],
    Vendor: [() => '/Settings?tab=vendors', 'maintenance'],
    User: [() => '/Settings?tab=users'],
    ApiKey: [() => '/Settings?tab=modules&section=api', 'api'],
    WebhookEndpoint: [() => '/Settings?tab=modules&section=webhooks', 'webhooks'],
};

export interface NameOptions {
    readonly texts: PageTexts;
    readonly modules: ModuleMap;
    /** A provider-hosted site (activity/recent.ts isHosted): the account of the provider has no name there */
    readonly hosted: boolean;
}

export class Names {
    readonly #db: Db;
    readonly #options: NameOptions;
    readonly #known = new Map<string, string | null>();
    /** The account of the provider and its login name; null when there is none to hide */
    readonly #provider: { readonly id: number; readonly username: string | null } | null;

    constructor(db: Db, options: NameOptions) {
        [this.#db, this.#options] = [db, options];
        const id = options.hosted ? firstAdmin(db) : null;
        this.#provider = id === null ? null : { id, username: this.#read('Users', id) };
    }

    #read(table: string, id: number): string | null {
        const key = `${table} ${id}`;
        let name = this.#known.get(key);
        if (name !== undefined) return name;
        if (table === 'Clients') {
            const row = get(this.#db, 'SELECT "FirstName", "LastName" FROM "Clients" WHERE "Id" = ?', int(id));
            name = row === undefined ? null : displayName(String(row['FirstName']), row['LastName'] as string | null);
        } else if (table === 'ClientServices') {
            // One whose client is gone counts as none (stock/service-read.ts)
            const row = get(this.#db, 'SELECT "s"."Name" FROM "ClientServices" AS "s" INNER JOIN "Clients" AS "c" ON "c"."Id" = "s"."ClientId" WHERE "s"."Id" = ?', int(id));
            name = row === undefined ? null : String(row['Name']);
        } else if (table === 'SoftwareEntries') {
            const row = get(this.#db, 'SELECT "Name", "Version" FROM "SoftwareEntries" WHERE "Id" = ?', int(id));
            name = row === undefined ? null : labelOf(String(row['Name']), row['Version'] as string | null);
        } else {
            const found = get(this.#db, `SELECT ${ident(NAMES[table]!)} AS "Name" FROM ${ident(table)} WHERE "Id" = ?`, int(id));
            name = found === undefined ? null : String(found['Name'] ?? '');
        }
        this.#known.set(key, name);
        return name;
    }

    /** A client by its name of today; one that is gone only by its number. */
    client(id: number): string {
        return this.#read('Clients', id) ?? this.#options.texts.t('Client {0} (deleted)', id);
    }

    /** The name of a login, or of the one with this Id. */
    account(username: string | null, id: number | null = null): string | null {
        if (this.#provider !== null && (id === this.#provider.id || (username !== null && username === this.#provider.username))) return this.#options.texts.t('Hosting provider');
        return username ?? (id === null ? null : this.#read('Users', id));
    }

    isProvider = (type: string | null, id: number | null): boolean => this.#provider !== null && type === 'User' && id === this.#provider.id;

    /** The login name of that account, for an entry whose numbers mean nothing here. */
    isProviderName = (username: unknown): boolean => typeof username === 'string' && username === this.#provider?.username;

    /** What a thing is called today; null when it is gone or has no table. */
    today(type: string, id: number): string | null {
        const table = OWN_TABLE.get(type);
        return table === undefined ? null : this.#read(table, id);
    }

    /** The page of a thing while it exists. */
    page(type: string, id: number): string | null {
        const page = Object.hasOwn(PAGES, type) ? PAGES[type] : undefined;
        if (page === undefined) return null;
        const [href, needs] = page;
        return (needs !== undefined && this.#options.modules[needs] !== true) || this.today(type, id) === null ? null : href(id);
    }

    /** An item or an account by its name of today, a deleted one by the last name the history has; null when there never was one. */
    everKnown(type: 'InventoryItem' | 'User', id: number): string | null {
        const now = this.today(type, id);
        if (now !== null) return now;
        const last = scalar(this.#db, `SELECT "v"."Data" FROM "AuditEntries" AS "e" INNER JOIN "AuditValues" AS "v" ON "v"."EntryId" = "e"."Id"
            WHERE "e"."EntityType" = ? AND "e"."EntityId" = ? AND "e"."TakenFrom" IS NULL ORDER BY "e"."At" DESC, "e"."Id" DESC LIMIT 1`, type, int(id));
        return typeof last === 'string' ? nameIn(last) : null;
    }
}

/** The name in the values of an entry; null for none, and for values that cannot be read. */
export function nameIn(data: string): string | null {
    try {
        const { name } = JSON.parse(data) as { name?: unknown };
        return typeof name === 'string' ? name : null;
    } catch {
        return null;
    }
}
