// The tab "Public View" of the Settings page (#65 step 11): the switch of the public stock page (modules/public-view), the code
// that embeds it and the items it shows, and their handlers. The address of a running tunnel is added by the script,
// wwwroot/js/settings-public-view.js, which asks /api/tunnel/status.
import type { Db } from '../../db/sqlite.ts';
import { cultureCompare } from '../../lib/collate.ts';
import { sortInTurns } from '../../lib/event-loop.ts';
import { setting, setValue } from '../../lib/settings.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { flag as truth, textOrNull as columnText } from '../../stock/dto.ts';
import { setItemPublic } from '../../stock/item-fields.ts';
import { Availability, byNameThenId, CONSUMABLE, ITEM_COLUMNS, kitMembers, pagedRows, REUSABLE, stockItem, type ItemType, type StockItem } from '../../stock/items.ts';
import { ENABLED_KEY } from '../public-view/routes.ts';
import { done, flag, number } from './answer.ts';
import { bookClick } from './booking.ts';
import { pageSizes } from './item-list.ts';
import type { Run, TabContent, View } from './types.ts';

interface ShownItem extends StockItem {
    readonly isPublic: boolean;
    readonly category: string | null;
    readonly color: string | null;
    readonly available: number;
}

/** Every item, by name in the order of the language. */
async function shownItems(db: Db, lang: string): Promise<ShownItem[]> {
    const found = new Map<number, Omit<ShownItem, 'available'>>();
    await pagedRows(db, `SELECT ${ITEM_COLUMNS}, "i"."IsPublic", "c"."Name" AS "cName", "c"."Color" AS "cColor"
        FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
        WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`, (r) => {
        const item = stockItem(r);
        found.set(item.id, { ...item, isPublic: truth(r['IsPublic']), category: columnText(r['cName']), color: columnText(r['cColor']) });
    });
    const counts = new Availability(found, kitMembers(db));
    const byName = cultureCompare(lang);
    return sortInTurns([...found.values()].map((item) => ({ ...item, available: counts.of(item) })), (a, b) => byName(a.name, b.name), byNameThenId);
}

function typeName({ texts: { t } }: PageContext, type: ItemType): string {
    return type === REUSABLE ? t('Reusable') : type === CONSUMABLE ? t('Consumable') : t('Kit');
}

// The category's colour goes into the style as it is, as the public page writes it
const row = (ctx: PageContext, item: ShownItem): Html => html`
                                    <tr>
                                        <td>
                                            <div class="form-check form-switch mb-0">
                                                <input class="form-check-input public-item-toggle" type="checkbox"
                                                       role="switch"
                                                       data-item-id="${item.id}"${attrs({ checked: item.isPublic })}
                                                       title="${ctx.texts.t('Toggle public visibility')}">
                                            </div>
                                        </td>
                                        <td class="fw-semibold">${item.name}</td>
                                        <td>
                                            <span class="badge ${item.type === REUSABLE ? 'bg-primary' : 'bg-success'} bg-opacity-75">
                                                ${typeName(ctx, item.type)}
                                            </span>
                                        </td>
                                        <td>${item.category === null || item.category === '' ? html`
                                            <span class="text-muted small">—</span>` : html`
                                            <span class="badge rounded-pill" style="background:${item.color ?? '#6c757d'};font-weight:500">
                                                ${item.category}
                                            </span>`}
                                        </td>
                                        <td>${item.available}</td>
                                    </tr>`;

const switchCard = ({ texts: { t, THtml } }: PageContext, raw: Uint8Array | null, enabled: boolean): Html => html`
        <div class="col-12">
            <div class="card">
                <div class="card-header fw-semibold d-flex align-items-center justify-content-between">
                    <span><i class="bi bi-eye me-2"></i>${t('Public View')}</span>
                    <span class="badge ${enabled ? 'bg-success' : 'bg-secondary'}">
                        ${enabled ? t('Enabled') : t('Disabled')}
                    </span>
                </div>
                <div class="card-body">
                    <p class="text-muted small mb-3">
                        ${THtml('When enabled, a public read-only page at <code>/public</code> shows items you mark below.')}
                        ${THtml('Embed it anywhere with an <code>&lt;iframe&gt;</code> — no login required.')}
                    </p>
                    <form method="post" class="d-flex align-items-center gap-3 mb-0" action="/Settings?handler=SavePublicViewSetting">
                        <div class="form-check form-switch mb-0">
                            <input class="form-check-input" type="checkbox" role="switch"
                                   id="publicViewEnabled" name="enabled" value="true"${attrs({ checked: enabled })}>
                            <label class="form-check-label fw-semibold" for="publicViewEnabled">
                                ${t('Enable public view')}
                            </label>
                        </div>
                        <button type="submit" class="btn btn-sm btn-primary">${t('Save')}</button>
                        ${tokenField(raw)}
                    </form>
                </div>
            </div>
        </div>`;

/** url: this site as the visitor reached it (the .NET app checked the host), so an address with its scheme */
const embedCard = ({ texts: { t } }: PageContext, url: string): Html => html`

            <div class="col-12">
                <div class="card">
                    <div class="card-header fw-semibold"><i class="bi bi-code-slash me-2"></i>${t('Embed Code')}</div>
                    <div class="card-body">
                        <p class="text-muted small mb-2">
                            ${t('Copy this tag into any web page. Use your tunnel URL for external access.')}
                        </p>
                        <div class="input-group input-group-sm mb-2">
                            <input type="text" id="embed-code" readonly class="form-control font-monospace small"
                                   value="${`<iframe src="${url}" width="100%" height="600" frameborder="0" style="border:none;border-radius:8px;"></iframe>`}">
                            <button class="btn btn-outline-secondary" type="button" onclick="copyEmbedCode(this)" title="${t('Copy')}">
                                <i class="bi bi-clipboard"></i>
                            </button>
                        </div>
                        <div class="form-text">
                            <i class="bi bi-link-45deg me-1"></i>
                            ${t('Direct link:')} <a${attrs({ href: url })} target="_blank">${url}</a>
                        </div>
                    </div>
                </div>
            </div>`;

function* page({ ctx, raw }: View, items: readonly ShownItem[] | null): Generator<Html> {
    const { texts, shell } = ctx, { t } = texts;
    yield html`
    <div class="row g-4">
${switchCard(ctx, raw, items !== null)}`;
    if (items !== null) {
        yield embedCard(ctx, `${shell.https ? 'https' : 'http'}://${shell.host}/public`);
        yield html`

            <div class="col-12">
                <div class="card">
                    <div class="card-header fw-semibold d-flex align-items-center justify-content-between">
                        <span><i class="bi bi-boxes me-2"></i>${t('Visible Items')}</span>
                        <span class="text-muted small">${t('{0} of {1} shown', items.filter((i) => i.isPublic).length, items.length)}</span>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-hover align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th style="width:48px">${t('Show')}</th>
                                    <th>${t('Name')}</th>
                                    <th>${t('Type')}</th>
                                    <th>${t('Category')}</th>
                                    <th>${t('Qty')}</th>
                                </tr>
                            </thead>
                            <tbody id="pubview-tbody">`;
        for (const item of items) yield row(ctx, item);
        yield html`
                            </tbody>
                        </table>
                    </div>
                    <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="pubview-pg-bar">
                        <span id="pubview-pg-range"></span>
                        <div class="d-flex align-items-center gap-1">
                            <select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('pubview-pg',this.value)">${pageSizes(texts, 50)}
                            </select>
                            <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="pubview-pg-prev" onclick="pgGo('pubview-pg',-1)">&#8249;</button>
                            <span class="px-1" id="pubview-pg-lbl"></span>
                            <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="pubview-pg-next" onclick="pgGo('pubview-pg',1)">&#8250;</button>
                        </div>
                    </div>
                </div>
            </div>`;
    }
    yield html`

    </div>`;
}

export const publicViewTab: TabContent = {
    body: async (v) => page(v, setting(v.db, ENABLED_KEY) === 'true' ? await shownItems(v.db, v.ctx.texts.lang) : null),
    scripts: ['/js/settings-public-view.js'],
};

export const savePublicViewSetting: Run = async (r) => {
    const enabled = flag(r.form, 'enabled') === true;
    await r.write((db) => setValue(db, ENABLED_KEY, enabled ? 'true' : null, new Date(r.deps.now())));
    return done('publicview', enabled ? r.t('Public view enabled.') : r.t('Public view disabled.'));
};

/** Whether the public page shows an item. An item that is gone is refused like in the other item handlers (#83). */
export const togglePublicItem: Run = (r) =>
    bookClick(r, (change) => setItemPublic(change, number(r.form, 'itemId') ?? 0, flag(r.form, 'isPublic') === true));
