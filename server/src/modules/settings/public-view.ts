// The tab "Public View" of the Settings page (#65 step 11): the switch of the public stock page (modules/public-view), the code
// that embeds it and the items it shows, and their handlers.
import type { Db } from '../../db/sqlite.ts';
import { cultureCompare } from '../../lib/collate.ts';
import { sortInTurns } from '../../lib/event-loop.ts';
import { setting, setValue } from '../../lib/settings.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { onOff, sheet } from '../../pages/sheet.ts';
import { flag as truth, textOrNull as columnText } from '../../stock/dto.ts';
import { setItemPublic } from '../../stock/item-fields.ts';
import { Availability, byNameThenId, CONSUMABLE, ITEM_COLUMNS, kitMembers, pagedRows, REUSABLE, stockItem, type ItemType, type StockItem } from '../../stock/items.ts';
import { ENABLED_KEY } from '../public-view/routes.ts';
import { done, flag, number } from './answer.ts';
import { bookClick } from './booking.ts';
import { pager, PAGERS } from './item-list.ts';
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
const categoryOf = (item: ShownItem): Html | null => item.category === null || item.category === '' ? null
    : html`<span class="il-set-dot" style="background:${item.color ?? '#6c757d'}"></span>${item.category}`;

// The name is no label of the switch: a click on it must not show an item to everybody
const row = (ctx: PageContext, item: ShownItem): Html => html`
                    <tr>
                        <td>
                            <div class="form-check form-switch">
                                <input class="form-check-input public-item-toggle" type="checkbox" role="switch"
                                       data-item-id="${item.id}"${attrs({ checked: item.isPublic })} title="${ctx.texts.t('Toggle public visibility')}" aria-label="${item.name}">
                            </div>
                        </td>
                        <td class="fw-semibold">${item.name}<small class="d-sm-none">${typeName(ctx, item.type)}${categoryOf(item) === null ? '' : html` &middot; ${categoryOf(item)}`}</small></td>
                        <td class="d-none d-sm-table-cell">${typeName(ctx, item.type)}</td>
                        <td class="d-none d-sm-table-cell">${categoryOf(item) ?? '—'}</td>
                        <td class="text-end"><span class="il-num">${item.available}</span></td>
                    </tr>`;

const switchCard = ({ texts: { t, THtml } }: PageContext, raw: Uint8Array | null, enabled: boolean): Html => sheet(t('Public View'), html`
            <p class="il-set-say">
                ${THtml('When enabled, a public read-only page at <code>/public</code> shows items you mark below.')}
                ${THtml('Embed it anywhere with an <code>&lt;iframe&gt;</code> — no login required.')}
            </p>
            <form method="post" action="/Settings?handler=SavePublicViewSetting">
                <div class="form-check form-switch">
                    <input class="form-check-input" type="checkbox" role="switch"
                           id="publicViewEnabled" name="enabled" value="true"${attrs({ checked: enabled })}>
                    <label class="form-check-label" for="publicViewEnabled">${t('Enable public view')}</label>
                </div>
                <div class="il-set-go"><button type="submit" class="btn il-btn il-btn-go">${t('Save')}</button></div>
                ${tokenField(raw)}
            </form>`, { icon: 'bi-eye', side: onOff(enabled, enabled ? t('Enabled') : t('Disabled')) });

/** url: this site as the visitor reached it (the front checked the host), so an address with its scheme */
const embedCard = ({ texts: { t } }: PageContext, url: string): Html => sheet(t('Embed Code'), html`
            <p class="il-set-say">${t('Copy this tag into any web page. For access from outside, use the public address of the server.')}</p>
            <div class="il-set-add">
                <input type="text" id="embed-code" readonly class="form-control font-monospace" aria-label="${t('Embed Code')}"
                       value="${`<iframe src="${url}" width="100%" height="600" frameborder="0" style="border:none;border-radius:8px;"></iframe>`}">
                <button class="btn il-btn" type="button" onclick="copyEmbedCode(this)" title="${t('Copy')}"><i class="bi bi-clipboard" aria-hidden="true"></i></button>
            </div>
            <p class="il-set-say mt-3 mb-0">${t('Direct link:')} <a${attrs({ href: url })} target="_blank">${url}</a></p>`, { icon: 'bi-code-slash' });

function* page({ ctx, raw }: View, items: readonly ShownItem[] | null): Generator<Html> {
    const { texts, shell } = ctx, { t } = texts;
    yield switchCard(ctx, raw, items !== null);
    if (items === null) return;
    yield embedCard(ctx, `${shell.https ? 'https' : 'http'}://${shell.host}/public`);
    yield html`
    <section class="il-sheet il-set-sheet">
        <div class="il-grp"><i class="bi bi-boxes" aria-hidden="true"></i><h2>${t('Visible Items')}</h2><span id="pubview-count" role="status">${t('{0} of {1} shown', items.filter((i) => i.isPublic).length, items.length)}</span></div>
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th class="il-set-switch">${t('Show')}</th>
                        <th>${t('Name')}</th>
                        <th class="d-none d-sm-table-cell">${t('Type')}</th>
                        <th class="d-none d-sm-table-cell">${t('Category')}</th>
                        <th class="text-end">${t('Qty')}</th>
                    </tr>
                </thead>
                <tbody id="pubview-tbody">`;
    for (const item of items) yield row(ctx, item);
    yield html`
                </tbody>
            </table>
        </div>${pager(texts, PAGERS.publicView, 50)}
    </section>`;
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
