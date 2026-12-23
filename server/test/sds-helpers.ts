// The safety data sheets of #65 step 7g against a loopback PubChem: one plain HTTP server on 127.0.0.1 answers its
// paths (by default from the fixtures of the contract's phase L, tests/contract/fixtures/lookups), so nothing leaves the
// machine (the loopback guard is on). A second of the lookups is 10 real ones (a budget of 100 s), so a computer that
// stands still for a while drops no answer; the tests of the budget and the write's deadline pass a clock only they move.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createLookups, type Service, type ServiceHost } from '../src/lib/outbound/get.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import type { Log } from '../src/signin/store.ts';
import { LONG_SECOND, SECOND, type LogLine, type Reply } from './lookup-helpers.ts';
import type { TestClock } from './outbound-clock.ts';
import { addItem, rows, setting, sql, stepApp, stepDb } from './step7-helpers.ts';

export { SECOND };
export const SDS_UA = 'InventoryStore/1.0 (sds-lookup)';
const FIXTURES = new URL('../../tests/contract/fixtures/lookups/', import.meta.url);

type T = { after(fn: () => Promise<void> | void): void };
/** Answers a path with its query; undefined: the fixture of phase L, else 404 with {}. */
export type PubChem = (path: string, req: IncomingMessage) => Reply | undefined | Promise<Reply | undefined>;

/** The answer of phase L's fake upstream for a PubChem path, or 404 with {}. */
export function fixture(path: string): Reply {
    const index = JSON.parse(readFileSync(new URL('index.json', FIXTURES), 'utf8')) as Record<string, { status: number; file: string }>;
    const hit = index[`pubchem.ncbi.nlm.nih.gov ${path}`];
    return hit === undefined ? [404, {}] : [hit.status, readFileSync(new URL(hit.file, FIXTURES), 'utf8')];
}
export const fixtureJson = (path: string): unknown => JSON.parse(fixture(path)[1] as string);

/** The fields a sheet of a fixture has, as .NET recorded them (expected/writes-lookups-online.json, sds-attach). */
export const ACETONE = {
    cid: '180', casNumber: '67-64-1', signalWord: 'Danger', pictograms: 'Flammable; Irritant',
    hazardStatements: 'H225 (100%): Highly Flammable liquid and vapor [Danger Flammable liquids]\nH319 (100%): Causes serious eye irritation '
        + '[Warning Serious eye damage/eye irritation]\nH336 (90%): May cause drowsiness or dizziness [Warning Specific target organ toxicity, '
        + 'single exposure; Narcotic effects]',
    precautionaryStatements: 'P210, P233, P240, P241, P242, P243, P261, P264+P265, P271, P280, P303+P361+P353, P304+P340, P305+P351+P338, '
        + 'P319, P337+P317, P370+P378, P403+P233, P403+P235, P405, and P501',
    sdsUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/180#section=Safety-and-Hazards',
};

/**
 * A loopback PubChem, its lookups, and the app with the sds module on and an item to attach to. With a clock the lookups
 * run on it, SECOND ms per second.
 */
export async function sdsApp(t: T & { after(fn: () => void): void }, answer: PubChem = () => undefined,
    { clock, wrap }: { readonly clock?: TestClock; readonly wrap?: (db: DbAccess) => DbAccess } = {}) {
    const got: string[] = [];
    const hung: string[] = [];
    const agents: string[] = [];
    const sockets = new Set<Socket>();
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        got.push(req.url!);
        agents.push(String(req.headers['user-agent']));
        const reply = (await answer(req.url!, req)) ?? fixture(req.url!);
        if (reply === 'hang') return void hung.push(req.url!);
        const [status, body] = reply;
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
    });
    server.on('connection', (s: Socket) => sockets.add(s));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    t.after(() => new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
    }));
    const services = Object.fromEntries((['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'] as const)
        .map((s) => [s, { origin, domain: `${s}.invalid` }])) as Record<Service, ServiceHost>;
    const lines: LogLine[] = [];
    const log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, fields });
    const lookups = createLookups({ log, outbound: 'loopback', second: clock === undefined ? LONG_SECOND : SECOND, services, ...clock });
    const file = stepDb(t, 'sds');
    const item = addItem(file, 'Solvent');
    const app = stepApp(file, undefined, wrap, { outbound: lookups, log });
    const lookUp = (name: string, options: { itemId?: number | string; culture?: string; roles?: string } = {}) =>
        app.call(`/api/sds/lookup?itemId=${options.itemId ?? item}&name=${encodeURIComponent(name)}`,
            { method: 'POST', type: null, culture: options.culture, roles: options.roles ?? 'Manager' });
    const sheets = () => rows(file, 'SELECT * FROM SafetyDataSheets ORDER BY Id');
    const cache = () => rows(file, 'SELECT Service, Query, Outcome, Result, FetchedAt, ExpiresAt FROM LookupCache ORDER BY Query');
    return { file, item, got, hung, agents, services, lookups, lines, ...app, lookUp, sheets, cache, setting: (k: string, v: string | null) => setting(file, k, v),
        sql: (statement: string, ...values: (string | number | null)[]) => sql(file, statement, ...values) };
}
