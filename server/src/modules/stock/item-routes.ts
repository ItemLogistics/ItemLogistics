// The changes of an item itself (#65 step 10i), which the Inventory page's handlers and .NET's quick-add made before
// (recorded in tests/contract/expected). All are for Admin and Manager:
//   POST /api/inventory/create      CREATE            {id, ownNumber}         ownNumber: the SKU its number template gave
//   POST /api/inventory/edit        EDIT              {ownNumber, keptNumber} keptNumber: the SKU it had already and keeps
//   POST /api/inventory/delete      {id}              empty
//   POST /api/inventory/convert     {id}              {newType}
//   POST /api/inventory/categories  {name, color}     {id, name, color}       the category made in the add and edit window
//   POST /api/inventory/quick-add   QUICK             the item's status       the scan window's new item
// The order of the checks and the answers are those of the bookings (book-routes.ts): the role, who books, the body, then
// the change in one transaction. An edit of an item whose stock changed while the form was open answers 409 {error,
// currentQuantity}; every other refusal 400 with its text as text/plain. A busy database, or a request whose time
// for a booking is over (guard.ts bookingTime: 12 s after the front sent it on, or the client left), answers 503 and
// writes nothing, so an item sent again is not made twice.
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { bindBody, isJsonNull, type Bound, type Fields } from '../../lib/json-body.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import { convertItem } from '../../stock/item-convert.ts';
import { deleteItem } from '../../stock/item-delete.ts';
import { createItem, StockChanged, updateItem } from '../../stock/item-write.ts';
import { CONSUMABLE, KIT, REUSABLE, type ItemType } from '../../stock/items.ts';
import { createCategory } from '../../stock/names.ts';
import { itemStatus } from '../../stock/status.ts';
import { language, user } from '../../visitor.ts';
import { isOn } from '../registry.ts';
import type { Texts, Translate } from '../texts/catalog.ts';

const WRITERS = ['Admin', 'Manager'];
/** Only a description is long. */
export const MAX_BYTES = 256 * 1024;

/** What the add and the edit window share. An emptied number field is null; tags is one text, the names joined by commas.
 *  selectedMetadataId: the product chosen in a lookup while the window was open. */
const FORM = {
    name: 'string?', quantity: 'int?', minimumQuantity: 'int?', sku: 'string?', location: 'string?', locationRequired: 'bool?', categoryId: 'int?',
    expiryDate: 'string?', scanWarning: 'string?', description: 'string?', tags: 'string?', allowPartial: 'bool?', numberTemplateId: 'int?',
    selectedMetadataId: 'int?',
} as const;
const CREATE = { ...FORM, itemType: 'string?' } as const;
// openingQuantity and openingLocation: what the form was opened with ('' for no location, which is not the same as null)
const EDIT = { ...FORM, id: 'int', openingQuantity: 'int?', openingLocation: 'string?' } as const;
const ITEM = { id: 'int' } as const;
const CATEGORY = { name: 'string?', color: 'string?' } as const;
const QUICK = { name: 'string?', quantity: 'int', itemType: 'int', location: 'string?', sku: 'string?', metadataId: 'int?' } as const;

const typeOf = (name: string | null): ItemType => (name === 'Reusable' ? REUSABLE : name === 'Kit' ? KIT : CONSUMABLE);
const tagsOf = (text: string | null): string[] => (text ?? '').split(',').map(trimNet).filter((name) => name !== '');

export function registerItemRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    // check refuses before the write lock is asked for; book answers with the JSON of the answer, or null for an empty one
    const route = <F extends Fields>(path: string, fields: F, book: (change: StockChange, input: Bound<F>) => Json,
        check: (input: Bound<F>, t: Translate) => void = () => {}): void => {
        app.post(path, async (c) => {
            const stop = refused(c, db, WRITERS);
            if (stop !== null) return stop;
            const visitor = user(c);
            if (visitor === null) {
                log('error', 'a change of an item without a readable user was not made', { path: c.req.path });
                return empty(c, 503);
            }
            const t = texts.translator(language(c));
            if (await isJsonNull(c, MAX_BYTES)) return empty(c, 400);
            const input = await bindBody(c, { fields, onError: 'json', maxBytes: MAX_BYTES }, t);
            if (input instanceof Response) return input;
            try {
                check(input, t);
                const answer = await bookStock(db!, whoOf(c), t, now, (change) => book(change, input), { request: bookingTime(c) });
                return answer === null ? empty(c, 200) : ok(c, answer);
            } catch (error) {
                if (error instanceof StockChanged) return ok(c, { error: error.message, currentQuantity: error.current }, 409);
                if (error instanceof Refused) return refusal(c, error.message);
                if (!isBusy(error)) throw error;
                log('warn', 'a change of an item was not made in time', { path: c.req.path, error: errorText(error) });
                return jsonError(c, 503, t('The data is in use right now. Nothing was booked. Try again.'));
            }
        });
    };

    route('/api/inventory/create', CREATE, (change, input) => {
        const { id, number } = createItem(change, {
            name: input.name ?? '', quantity: input.quantity ?? 0, minimum: input.minimumQuantity ?? 0, type: typeOf(input.itemType), sku: input.sku,
            location: input.location, locationRequired: input.locationRequired ?? false, categoryId: input.categoryId,
            metadataId: input.selectedMetadataId, isMatched: input.selectedMetadataId !== null,
            expiry: input.expiryDate, scanWarning: input.scanWarning, description: input.description, tags: tagsOf(input.tags),
            allowPartial: input.allowPartial ?? false, templateId: input.numberTemplateId,
        });
        return { id, ownNumber: number };
    }, (input, t) => {
        if (isBlank(input.name)) throw new Refused(t('Name is required.'));
        const kit = typeOf(input.itemType) === KIT;
        if (kit && !db!.read((d) => isOn(d, 'kits'))) throw new Refused(t('The Kits module is not enabled.'));
        // A kit holds no stock of its own
        if (input.quantity === null && !kit) throw new Refused(t('Enter the quantity as a whole number.'));
    });
    route('/api/inventory/edit', EDIT, (change, input) => ({
        ...updateItem(change, input.id, {
            name: input.name, quantity: input.quantity, openingQuantity: input.openingQuantity, minimum: input.minimumQuantity ?? 0, sku: input.sku,
            location: input.location, openingLocation: input.openingLocation, locationRequired: input.locationRequired, categoryId: input.categoryId,
            selectedMetadataId: input.selectedMetadataId, expiry: input.expiryDate, scanWarning: input.scanWarning, description: input.description,
            tags: tagsOf(input.tags), allowPartial: input.allowPartial ?? false, templateId: input.numberTemplateId,
        }),
    }));
    route('/api/inventory/delete', ITEM, (change, { id }) => {
        deleteItem(change, id);
        return null;
    });
    route('/api/inventory/convert', ITEM, (change, { id }) => ({ newType: convertItem(change, id) }));
    route('/api/inventory/categories', CATEGORY, (change, { name, color }) => ({ ...createCategory(change, name, color) }));
    route('/api/inventory/quick-add', QUICK, (change, input) => itemStatus(change.db, createItem(change, {
        name: input.name ?? '', quantity: input.quantity, minimum: 0, type: input.itemType === CONSUMABLE ? CONSUMABLE : REUSABLE, sku: input.sku,
        location: input.location, locationRequired: false, categoryId: null, metadataId: input.metadataId, expiry: null, scanWarning: null,
        description: null, tags: [], allowPartial: false, templateId: null,
    }).id));
}

/** Results.Text(message, "text/plain") with 400: the windows show the body as it is. */
const refusal = (c: Context, message: string): Response => c.body(message, 400, { 'Content-Type': 'text/plain' });
