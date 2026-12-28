// The tab "Locations" of the Settings page (#65 step 11; _Locations.cshtml before): the list, the windows that add, rename (or
// put together) and fill a location, make it a check place (#9) or put it into another one (#23), and their handlers. The rules are
// in stock/locations.ts and stock/item-location.ts, the script is browser/settings-locations.ts.
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { emptyList, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import { placeOr, setItemLocation as placeItem } from '../../stock/item-location.ts';
import * as places from '../../stock/locations.ts';
import { language } from '../../visitor.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { itemWindow, pager, PAGERS, twoLists } from './item-list.ts';
import type { Run, TabContent } from './types.ts';

const TAB = 'locations';

function row(ctx: PageContext, raw: Uint8Array | null, { id, name, items, pieces, check, above, boxes, conditions, orders }: places.LocationRow): Html {
    const { t, tn } = ctx.texts;
    return html`
                    <tr>
                        <td class="fw-semibold">${name}${above.length === 0 ? '' : html`
                            <small>${t('on {0}', ctx.place(above[0]!.name))}</small>`}</td>
                        <td class="text-end"><span class="il-num">${items}</span>${pieces === 0 ? '' : html`
                            <small>${tn(pieces, '{0} piece with a serial number', '{0} pieces with a serial number')}</small>`}${boxes === 0 ? '' : html`
                            <small>${tn(boxes, '{0} other location here', '{0} other locations here')}</small>`}</td>
                        <td>
                            <div class="form-check form-switch">
                                <input type="checkbox" class="form-check-input" role="switch" autocomplete="off" data-check-place="${id}"
                                       data-name="${name}" onchange="setCheckPlace(this)" aria-label="${t('Check place')}"${attrs({ checked: check })}>
                            </div>
                        </td>
                        <td class="il-set-acts">
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq" data-name="${name}" onclick="openManageLocationModal(this.dataset.name)" title="${t('Manage items')}"><i class="bi bi-list-ul" aria-hidden="true"></i></button>${ctx.modules['reports'] !== true || ctx.modules['labels'] !== true ? '' : html`
                            <a class="btn il-btn il-btn-quiet il-btn-sq" href="/Reports?tab=barcodes&amp;show=locations&amp;pick=${id}" title="${t('Print label')}" aria-label="${t('Print label')}"><i class="bi bi-printer" aria-hidden="true"></i></a>`}
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq" data-id="${id}" data-name="${name}" onclick="openRenameLocationModal(this.dataset)" title="${t('Rename')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq" data-id="${id}" data-name="${name}" data-above="${above.map((p) => p.id).join(' ')}" onclick="openPutLocationModal(this.dataset)" title="${t('Put into another location')}"><i class="bi bi-box-arrow-in-down" aria-hidden="true"></i></button>
                            <form method="post" data-name="${name}" data-count="${items}"${pieces === 0 ? '' : html` data-pieces="${pieces}"`}${boxes === 0 ? '' : html` data-boxes="${boxes}"`}${conditions.length === 0 ? '' : html` data-conditions="${conditions.map((c) => t("'{0}'", c)).join(', ')}"`}${orders === 0 ? '' : html` data-orders="${orders}"`}
                                  onsubmit="return confirmDeleteLocation(this.dataset)" action="/Settings?handler=DeleteLocation">
                                <input type="hidden" name="id" value="${id}">
                                <input type="hidden" name="items" value="${items}">${pieces === 0 ? '' : html`
                                <input type="hidden" name="pieces" value="${pieces}">`}${boxes === 0 ? '' : html`
                                <input type="hidden" name="boxes" value="${boxes}">`}${conditions.length === 0 ? '' : html`
                                <input type="hidden" name="conditions" value="${conditions.length}">`}${orders === 0 ? '' : html`
                                <input type="hidden" name="orders" value="${orders}">`}
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                        </td>
                    </tr>`;
}

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly places.LocationRow[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield emptyList('bi-geo-alt', t('There are no locations yet.'));
        return;
    }
    yield html`
    <div id="check-place-note" class="d-none" role="status"></div>
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Location')}</th>
                        <th class="text-end">${t('Items')}</th>
                        <th>${t('Check place')}</th>
                        <th class="text-end no-print">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody id="locs-tbody">`;
    for (const place of rows) yield row(ctx, raw, place);
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx.texts, PAGERS.locations, 10)}
    </div>
    <p class="il-set-say"><strong>${t('Check place')}</strong>: ${t('Returned items wait here until they are released. Until then they are not available.')}</p>`;
}

const manageWindow = ({ texts }: PageContext): Html => itemWindow(texts, {
    id: 'manageLocationModal', prefix: 'mgr', list: 'mgr-at-list', title: texts.THtml('Items at {0}', html`<span id="mgr-loc-name"></span>`),
    inside: texts.t('Currently here'), others: texts.t('Add an item to this location'),
    add: html`<button type="button" class="btn il-btn" onclick="mgrAddItem()">`,
});

const windows = (ctx: PageContext, raw: Uint8Array | null): Html => {
    const { texts } = ctx, { t } = texts;
    return html`

    <div class="modal fade il-win" id="addLocationModal" tabindex="-1" aria-labelledby="add-location-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-location-title', t('Add Location'))}
                <form method="post" action="/Settings?handler=CreateLocation">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="add-loc-name">${t('Location Name')} <span class="text-danger">*</span></label>
                            <input type="text" name="name" id="add-loc-name" class="form-control" required maxlength="200" placeholder="${t('e.g. Shelf A3, Bin 12')}" autocomplete="off">
                        </div>
                    </div>${windowFoot(texts, t('Add'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="renameLocationModal" tabindex="-1" aria-labelledby="rename-location-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'rename-location-title', t('Rename Location'))}
                <form method="post" action="/Settings?handler=RenameLocation">
                    <div class="modal-body">
                        <input type="hidden" name="id" id="renameLocId">
                        <input type="hidden" name="mergeInto" id="renameLocMerge" disabled>
                        <div class="il-form">
                            <label for="renameLocFromDisplay">${t('Current name')}</label>
                            <input id="renameLocFromDisplay" class="form-control" readonly>
                            <label for="renameLocTo">${t('New name')} <span class="text-danger">*</span></label>
                            <input name="name" id="renameLocTo" class="form-control" required maxlength="200" autocomplete="off" oninput="checkNewLocationName()">
                        </div>
                        <p class="il-set-say mt-3 mb-0" id="renameLocHint">${t('All items currently at this location will be updated. The printed label stays valid.')}</p>
                        <div class="alert alert-warning mt-3 mb-0 d-none" id="renameLocWarning" role="status"></div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn il-btn il-btn-go" id="renameLocSubmit">${t('Rename')}</button>
                    </div>
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="putLocationModal" tabindex="-1" aria-labelledby="put-location-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'put-location-title', t('Put into another location'))}
                <form method="post" action="/Settings?handler=PutLocation">
                    <div class="modal-body">
                        <input type="hidden" name="id" id="putLocId">
                        <div class="il-form">
                            <label for="putLocName">${t('Location')}</label>
                            <input id="putLocName" class="form-control" readonly>
                            <label for="putLocParent">${t('Is in')}</label>
                            <select name="parent" id="putLocParent" class="form-select" autocomplete="off">
                                <option value="">${t('Not in another location')}</option>
                            </select>
                        </div>
                    </div>${windowFoot(texts, t('Save'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="checkPlaceModal" tabindex="-1" aria-labelledby="check-place-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'check-place-title', t('Check place'))}
                <div class="modal-body">
                    <p id="check-place-why"></p>
                    <ul id="check-place-items" class="small text-break"></ul>
                    <div class="il-form">
                        <label for="check-place-to">${t('New place for these items')}</label>
                        <select id="check-place-to" class="form-select" autocomplete="off"></select>
                    </div>
                    <div id="check-place-error" class="text-danger small mt-2 d-none" role="alert"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn il-btn" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="button" class="btn il-btn il-btn-go" id="check-place-save" onclick="moveAndSetCheckPlace()">${t('Save')}</button>
                </div>
            </div>
        </div>
    </div>${manageWindow(ctx)}`;
};

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly places.LocationRow[]): Generator<Html> {
    const { t } = ctx.texts;
    yield tabHead(t('Locations'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addLocationModal"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Location')}</button>`);
    yield* list(ctx, raw, rows);
    yield windows(ctx, raw);
}

export const locationsTab: TabContent = {
    body: ({ ctx, db, raw }) => page(ctx, raw, places.locationRows(db, ctx.texts.lang)),
    scripts: ['/js/settings-catalog.js', '/js/settings-locations.js'],
};

/**
 * The items of a location, named exactly, and the others with where they are; without a name those that have no place.
 * pieces: the numbered pieces with their own shelf there, only when there are any.
 */
export const locationItemsJson: Run = async (r) => {
    const asked = queryValues(r.c.req.url, 'location')[0];
    const location = isBlank(asked) ? null : asked!;
    const { inside, others } = await twoLists(r, (item) => item.location === location, (item) => ({ location: item.location ?? '' }));
    const pieces = location === null ? [] : places.piecesAtPlace(r.db, location);
    return jsonAnswer({ atLocation: inside, others, ...(pieces.length === 0 ? {} : { pieces: pieces.map((p) => ({ ...p })) }) });
};

/** The names an item can have as its usual place, so none of a check place. */
export const locationsJson: Run = (r) => jsonAnswer(places.locationRows(r.db, language(r.c)).filter((l) => !l.check).map((l) => l.name));

export const createLocation: Run = (r) => {
    const name = textOrNull(r.form, 'name');
    return bookForm(r, TAB, (change) => {
        places.createLocation(change, name);
        return r.t("Location '{0}' created.", trimNet(name!));
    });
};

export const renameLocation: Run = (r) => {
    const name = textOrNull(r.form, 'name'), mergeInto = number(r.form, 'mergeInto');
    return bookForm(r, TAB, (change) => {
        places.renameLocation(change, number(r.form, 'id') ?? 0, name, mergeInto);
        return mergeInto === null ? r.t("Location renamed to '{0}'.", trimNet(name!)) : r.t('Locations merged.');
    });
};

export const deleteLocation: Run = (r) => bookForm(r, TAB, (change) => {
    places.deleteLocation(change, number(r.form, 'id') ?? 0, number(r.form, 'items') ?? 0, number(r.form, 'pieces') ?? 0, number(r.form, 'boxes') ?? 0,
        number(r.form, 'conditions') ?? 0, number(r.form, 'orders') ?? 0);
    return r.t('Location deleted.');
});

/** Puts a location into another one with everything in it, or into none: an empty parent. A form without one is refused. */
export const putLocation: Run = (r) => bookForm(r, TAB, (change) => {
    const id = number(r.form, 'id') ?? 0, [entered] = r.form('parent');
    const parent = entered !== undefined && isBlank(entered) ? null : number(r.form, 'parent') ?? 0;
    if (!places.putInside(change, id, parent)) return r.t('Nothing was changed.');
    const { name } = placeOr(change, id);
    return parent === null ? r.t("'{0}' is no longer in another location.", name) : r.t('{0} moved to {1}.', name, placeOr(change, parent).name);
});

export const setItemLocation: Run = (r) =>
    bookClick(r, (change) => placeItem(change, number(r.form, 'itemId') ?? 0, textOrNull(r.form, 'newLocation')));

/** Makes a location a check place, or an ordinary one again. Its items are listed when they need another place first (moveTo). */
export const setCheckPlace: Run = (r) => bookClick(r, (change) => {
    const on = flag(r.form, 'on') === true;
    const name = places.setCheckPlace(change, number(r.form, 'id') ?? 0, on, number(r.form, 'moveTo'));
    return { message: on ? r.t("'{0}' is now a check place.", name) : r.t("'{0}' is no longer a check place.", name) };
}, (error) => (error instanceof places.ItemsThere ? { items: error.items.map((i) => ({ ...i })), more: error.more } : {}));
