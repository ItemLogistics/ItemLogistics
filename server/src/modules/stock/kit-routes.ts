// The kits (#65 step 10e), answered as the .NET handlers answered them (Program.cs before 10e; recorded in
// tests/contract/expected). The first four were page handlers of the item window:
//   GET  /api/inventory/kit/{id:int}/components       any signed-in visitor: {components, buildable}
//   POST /api/inventory/kit/link, /quantity           Admin, Manager   {kitId, componentItemId, quantity}
//   POST /api/inventory/kit/unlink                    Admin, Manager   {kitId, componentItemId}: refused for an item that is
//                                                     no member (#83)
//   POST /api/inventory/kit/checkout                  Admin, Manager, Staff   {kitId, quantity, checkedOutBy, clientId, notes,
//                                                     allowPartialFallback, jobNumber}: {completed, needsConfirmation,
//                                                     allowPartial, shortages}, so that the page can offer what is there
//   POST /api/inventory/kit/checkin                   Admin, Manager, Staff   {kitCheckoutId, usage}: without usage nobody counted
//   POST /api/inventory/kit/lost                      Admin, Manager   {kitCheckoutId}
//   GET  /api/inventory/kit/reconcile/meta/{id:int}   Admin, Manager, Staff: whether to count, and what
//   GET  /api/inventory/kit/reconcile/pending         Admin, Manager: the kits that wait for their count
//   POST /api/inventory/kit/reconcile                 Admin, Manager   {kitCheckoutId, usage}
// While the module kits is off they answer 404 without a body, before the body is read. Not the check-in: a kit that is
// still out can always come back. The two reads of the count are then empty, also while kits are not counted.
import type { Hono } from 'hono';
import { run, type Db } from '../../db/sqlite.ts';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { moduleRefused, refused, SIGNED_IN } from '../../lib/guard.ts';
import type { Log } from '../../signin/store.ts';
import { Refused } from '../../stock/change.ts';
import { availableOf, itemById } from '../../stock/item-row.ts';
import { KIT } from '../../stock/items.ts';
import { checkInKit, checkOutKit, linkMember, markKitLost, setMemberQuantity, unlinkMember } from '../../stock/kit-book.ts';
import { countRequest, countsKits, pendingJson, reconcileKit, type Usage } from '../../stock/kit-count.ts';
import { pendingReconciliations } from '../../stock/kits.ts';
import { kitLines } from '../../stock/status.ts';
import { language } from '../../visitor.ts';
import { isOn } from '../registry.ts';
import type { Texts } from '../texts/catalog.ts';
import { bookingRoutes, STAFF, WRITERS } from './booking.ts';

const MEMBER = { kitId: 'int', componentItemId: 'int' } as const;
const MEMBER_QUANTITY = { ...MEMBER, quantity: 'int' } as const;
const CHECKOUT = {
    kitId: 'int', quantity: { type: 'int', default: 1 }, checkedOutBy: 'string?', clientId: 'int?', notes: 'string?', allowPartialFallback: 'bool', jobNumber: 'string?',
} as const;
const USAGE = { type: 'list', of: { consumableItemId: 'int', usedQuantity: 'int' } } as const;
const COUNT = { kitCheckoutId: 'int', usage: USAGE } as const;
const OUT = { kitCheckoutId: 'int' } as const;

const given = (usage: readonly (Usage | null)[]): Usage[] => usage.filter((u) => u !== null);
const kitsOn = (db: Db): boolean => isOn(db, 'kits');

export function registerKitRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/inventory/kit/link', WRITERS, MEMBER_QUANTITY, linkMember, kitsOn);
    route('/api/inventory/kit/unlink', WRITERS, MEMBER, unlinkMember, kitsOn);
    route('/api/inventory/kit/quantity', WRITERS, MEMBER_QUANTITY, setMemberQuantity, kitsOn);
    route('/api/inventory/kit/checkout', STAFF, CHECKOUT, (change, input) => {
        if (isBlank(input.checkedOutBy)) throw new Refused(change.t('Enter a borrower name first.'));
        return checkOutKit(change, input);
    }, kitsOn);
    route('/api/inventory/kit/checkin', STAFF, COUNT, (change, { kitCheckoutId, usage }) => checkInKit(change, kitCheckoutId, usage === null ? null : given(usage)));
    route('/api/inventory/kit/reconcile', WRITERS, COUNT, (change, { kitCheckoutId, usage }) => reconcileKit(change, kitCheckoutId, given(usage ?? [])), countsKits);
    route('/api/inventory/kit/lost', WRITERS, OUT, (change, input) => markKitLost(change, input.kitCheckoutId), kitsOn);

    // One read transaction, so that the parts of an answer fit together
    const read = <T>(body: (d: Db) => T): T => db!.read((d) => {
        run(d, 'BEGIN');
        try {
            return body(d);
        } finally {
            if (d.isTransaction) run(d, 'COMMIT');
        }
    });

    app.get('/api/inventory/kit/:id/components', (c) => {
        const stop = refused(c, db, SIGNED_IN) ?? moduleRefused(c, db, 'kits');
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const kit = read((d) => itemById(d, id));
        const t = texts.translator(language(c));
        if (kit === null) return jsonError(c, 404, t('Kit not found.'));
        return ok(c, { components: kitLines(kit, 'name'), buildable: kit.type === KIT ? availableOf(kit) : 0 });
    });

    app.get('/api/inventory/kit/reconcile/meta/:kitCheckoutId', (c) => {
        const stop = refused(c, db, STAFF);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('kitCheckoutId'));
        return id === null ? empty(c, 404) : ok(c, read((d) => countRequest(d, id)));
    });

    app.get('/api/inventory/kit/reconcile/pending', (c) => refused(c, db, WRITERS)
        ?? ok(c, read((d) => (countsKits(d) ? pendingReconciliations(d).map(pendingJson) : []))));
}
