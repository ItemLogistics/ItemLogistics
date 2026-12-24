// The tab "Locations" of the Settings page (#65 step 11; _Locations.cshtml before): the list, the windows that add, rename (or
// put together) and fill a location or make it a check place (#9), and their handlers. The rules are in stock/locations.ts and stock/item-location.ts,
// the script is wwwroot/js/settings-locations.js.
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { setItemLocation as placeItem } from '../../stock/item-location.ts';
import * as places from '../../stock/locations.ts';
import { language } from '../../visitor.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { pageSizes, twoLists } from './item-list.ts';
import type { Run, TabContent } from './types.ts';

const TAB = 'locations';

function row(ctx: PageContext, raw: Uint8Array | null, { id, name, items, pieces, check }: places.LocationRow): Html {
    const { t, tn } = ctx.texts;
    return html`
                        <tr>
                            <td class="fw-semibold">${name}</td>
                            <td class="text-end text-muted">${items}${pieces === 0 ? '' : html`
                                <div class="small">${tn(pieces, '{0} piece with a serial number', '{0} pieces with a serial number')}</div>`}</td>
                            <td class="text-center">
                                <div class="form-check form-switch d-inline-block mb-0">
                                    <input type="checkbox" class="form-check-input" role="switch" autocomplete="off" data-check-place="${id}"
                                           data-name="${name}" onchange="setCheckPlace(this)" aria-label="${t('Check place')}"${attrs({ checked: check })}>
                                </div>
                            </td>
                            <td class="text-end">
                                <button class="btn btn-sm btn-outline-primary me-1"
                                        data-name="${name}" onclick="openManageLocationModal(this.dataset.name)"
                                        title="${t('Manage items')}">
                                    <i class="bi bi-list-ul"></i>
                                </button>${ctx.modules['reports'] !== true || ctx.modules['labels'] !== true ? '' : html`
                                <a class="btn btn-sm btn-outline-secondary me-1" href="/Reports?tab=barcodes&amp;show=locations&amp;pick=${id}"
                                   title="${t('Print label')}" aria-label="${t('Print label')}">
                                    <i class="bi bi-printer"></i>
                                </a>`}
                                <button class="btn btn-sm btn-outline-secondary me-1"
                                        data-id="${id}" data-name="${name}" onclick="openRenameLocationModal(this.dataset)"
                                        title="${t('Rename')}">
                                    <i class="bi bi-pencil"></i>
                                </button>
                                <form method="post" class="d-inline" data-name="${name}" data-count="${items}"${pieces === 0 ? '' : html` data-pieces="${pieces}"`}
                                      onsubmit="return confirmDeleteLocation(this.dataset)" action="/Settings?handler=DeleteLocation">
                                    <input type="hidden" name="id" value="${id}">
                                    <input type="hidden" name="items" value="${items}">${pieces === 0 ? '' : html`
                                    <input type="hidden" name="pieces" value="${pieces}">`}
                                    <button type="submit" class="btn btn-sm btn-outline-danger" title="${t('Delete')}">
                                        <i class="bi bi-trash"></i>
                                    </button>
                                    ${tokenField(raw)}
                                </form>
                            </td>
                        </tr>`;
}

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly places.LocationRow[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield html`
    <div class="text-center py-5 text-muted">
        <i class="bi bi-geo-alt display-4"></i>
        <p class="mt-2">${t('There are no locations yet.')}</p>
    </div>`;
        return;
    }
    yield html`
    <div id="check-place-note" class="d-none" role="status"></div>
    <div class="card">
        <div class="table-responsive">
            <table class="table table-hover align-middle mb-0">
                <thead class="table-light">
                    <tr>
                        <th>${t('Location')}</th>
                        <th class="text-end">${t('Items')}</th>
                        <th class="text-center">${t('Check place')}</th>
                        <th class="text-end no-print">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody id="locs-tbody">`;
    for (const place of rows) yield row(ctx, raw, place);
    yield html`
                </tbody>
            </table>
        </div>
        <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="locs-pg-bar">
            <span id="locs-pg-range"></span>
            <div class="d-flex align-items-center gap-1">
                <select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('locs-pg',this.value)">${pageSizes(ctx.texts, 10)}
                </select>
                <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="locs-pg-prev" onclick="pgGo('locs-pg',-1)">&#8249;</button>
                <span class="px-1" id="locs-pg-lbl"></span>
                <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="locs-pg-next" onclick="pgGo('locs-pg',1)">&#8250;</button>
            </div>
        </div>
    </div>
    <p class="text-muted small mt-2 mb-0"><strong>${t('Check place')}</strong>: ${t('Returned items wait here until they are released. Until then they are not available.')}</p>`;
}

const windows = ({ texts: { t, THtml } }: PageContext, raw: Uint8Array | null): Html => html`

<div class="modal fade" id="addLocationModal" tabindex="-1">
    <div class="modal-dialog modal-sm">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title">${t('Add Location')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <form method="post" action="/Settings?handler=CreateLocation">
                <div class="modal-body">
                    <label class="form-label" for="add-loc-name">${t('Location Name')} <span class="text-danger">*</span></label>
                    <input type="text" name="name" id="add-loc-name" class="form-control" required maxlength="200" placeholder="${t('e.g. Shelf A3, Bin 12')}" autocomplete="off">
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="submit" class="btn btn-primary">${t('Add')}</button>
                </div>
                ${tokenField(raw)}
            </form>
        </div>
    </div>
</div>

<div class="modal fade" id="renameLocationModal" tabindex="-1">
    <div class="modal-dialog modal-sm">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title">${t('Rename Location')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <form method="post" action="/Settings?handler=RenameLocation">
                <div class="modal-body">
                    <input type="hidden" name="id" id="renameLocId">
                    <input type="hidden" name="mergeInto" id="renameLocMerge" disabled>
                    <div class="mb-3">
                        <label class="form-label">${t('Current name')}</label>
                        <input id="renameLocFromDisplay" class="form-control" readonly>
                    </div>
                    <div class="mb-3">
                        <label class="form-label">${t('New name')} <span class="text-danger">*</span></label>
                        <input name="name" id="renameLocTo" class="form-control" required maxlength="200" autocomplete="off" oninput="checkNewLocationName()">
                    </div>
                    <p class="text-muted small mb-0" id="renameLocHint">${t('All items currently at this location will be updated. The printed label stays valid.')}</p>
                    <div class="alert alert-warning small py-2 mb-0 d-none" id="renameLocWarning"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                    <button type="submit" class="btn btn-primary" id="renameLocSubmit">${t('Rename')}</button>
                </div>
                ${tokenField(raw)}
            </form>
        </div>
    </div>
</div>

<div class="modal fade" id="checkPlaceModal" tabindex="-1">
    <div class="modal-dialog">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title">${t('Check place')}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body">
                <p id="check-place-why"></p>
                <ul id="check-place-items" class="small text-break"></ul>
                <label class="form-label" for="check-place-to">${t('New place for these items')}</label>
                <select id="check-place-to" class="form-select" autocomplete="off"></select>
                <div id="check-place-error" class="text-danger small mt-2 d-none"></div>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                <button type="button" class="btn btn-primary" id="check-place-save" onclick="moveAndSetCheckPlace()">${t('Save')}</button>
            </div>
        </div>
    </div>
</div>

<div class="modal fade" id="manageLocationModal" tabindex="-1">
    <div class="modal-dialog modal-lg">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title">${THtml('Items at {0}', html`<span id="mgr-loc-name"></span>`)}</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body">
                <div id="mgr-loading" class="text-center py-4">
                    <div class="spinner-border text-primary" role="status"></div>
                </div>
                <div id="mgr-content" class="d-none">
                    <h6 class="fw-semibold mb-2">${t('Currently here')}</h6>
                    <div id="mgr-at-list" class="mb-4"></div>
                    <h6 class="fw-semibold mb-2">${t('Add an item to this location')}</h6>
                    <div class="d-flex gap-2">
                        <select id="mgr-add-select" class="form-select form-select-sm"></select>
                        <button type="button" class="btn btn-sm btn-primary flex-shrink-0" onclick="mgrAddItem()">
                            <i class="bi bi-plus-lg me-1"></i>${t('Add')}
                        </button>
                    </div>
                </div>
                <div id="mgr-error" class="text-danger small mt-2 d-none"></div>
            </div>
        </div>
    </div>
</div>`;

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly places.LocationRow[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
<div class="d-flex justify-content-between align-items-center mb-3">
    <h5 class="mb-0">${t('Locations')}</h5>
    <button class="btn btn-primary btn-sm" data-bs-toggle="modal" data-bs-target="#addLocationModal">
        <i class="bi bi-plus-lg me-1"></i> ${t('Add Location')}
    </button>
</div>
`;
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
    places.deleteLocation(change, number(r.form, 'id') ?? 0, number(r.form, 'items') ?? 0, number(r.form, 'pieces') ?? 0);
    return r.t('Location deleted.');
});

export const setItemLocation: Run = (r) =>
    bookClick(r, (change) => placeItem(change, number(r.form, 'itemId') ?? 0, textOrNull(r.form, 'newLocation')));

/** Makes a location a check place, or an ordinary one again. Its items are listed when they need another place first (moveTo). */
export const setCheckPlace: Run = (r) => bookClick(r, (change) => {
    const on = flag(r.form, 'on') === true;
    const name = places.setCheckPlace(change, number(r.form, 'id') ?? 0, on, number(r.form, 'moveTo'));
    return { message: on ? r.t("'{0}' is now a check place.", name) : r.t("'{0}' is no longer a check place.", name) };
}, (error) => (error instanceof places.ItemsThere ? { items: error.items.map((i) => ({ ...i })), more: error.more } : {}));
