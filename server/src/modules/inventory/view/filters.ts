// What narrows and orders the list of the Inventory page (#199): the chips with their numbers, each a link, so that the back
// button, a reload and an address that is sent on show the same list; and in the head of the list the categories and the order. The
// search is the desk field of the page (layout/desk.ts): inventory-list.js adds its text to a link before it is followed
// (data-keep-search) and to the form.
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import type { PageTexts } from '../../../pages/texts.ts';
import { listQuery, type InventoryList, type InventoryQuery, type Kind, type State } from '../data.ts';
import { SORT_KEYS, sortOf, sortText, type SortKey } from '../sort.ts';

/** The icon of each kind, in its chip and in the rows. */
export const KIND_ICON = { reusable: 'arrow-repeat', consumable: 'box', kit: 'box-seam' } as const satisfies Record<Kind, string>;

const stateWords = ({ t }: PageTexts): readonly (readonly [State | null, string])[] => [
    [null, t('All')], ['low', t('Low Stock')], ['exp', t('Expired or expiring soon')], ['lost', t('Lost')], ['check', t('In check')], ['aside', t('Prepared')], ['inst', t('Installed')], ['cond', t('With a condition')], ['out', t('Checked Out')],
    ['free', t('Available')], ['late', t('Overdue')], ['maint', t('Maintenance due')],
];
/** These three have a chip only while they are chosen: the overview leads to them. */
const ONLY_CHOSEN: readonly (State | null)[] = ['free', 'late', 'maint'];

const chip = (address: string, words: string, count: number, chosen: boolean, icon: string | null = null): Html => html`
        <a class="il-chip" href="/Inventory${address}" data-keep-search${attrs({ 'aria-current': chosen ? 'true' : null })}>${icon === null ? '' : html`<i class="bi bi-${icon}" aria-hidden="true"></i>`}${words} ${count}</a>`;

/** A chosen chip leads to the list without it. */
export function chips({ texts, modules }: PageContext, query: InventoryQuery, { states, kinds, hasKits, hasInstalled, hasCondition, hasAside }: InventoryList): Html {
    const { t } = texts;
    // A site without machines has no chip for them, one where no piece has a condition none for that, and one with nothing set aside none for that
    const hidden: readonly (State | null)[] = [...ONLY_CHOSEN, ...(hasInstalled ? [] : ['inst'] as const), ...(hasCondition ? [] : ['cond'] as const), ...(hasAside ? [] : ['aside'] as const)];
    const kind = (key: Kind, words: string): Html =>
        chip(listQuery(query, { type: query.type === key ? null : key }), words, kinds.get(key) ?? 0, query.type === key, KIND_ICON[key]);
    return html`
<div class="il-chips">
    <div role="group" aria-label="${t('Status')}">${join(stateWords(texts).filter(([state]) => !hidden.includes(state) || state === query.state).map(([state, words]) =>
        chip(listQuery(query, { state: state === query.state ? null : state }), words, states.get(state) ?? 0, state === query.state)))}
    </div>
    <div role="group" aria-label="${t('Type')}">${kind('reusable', t('Reusable'))}${kind('consumable', t('Consumable'))}${modules['kits'] === true || hasKits ? kind('kit', t('Kit')) : ''}
    </div>
</div>`;
}

/** The names of the columns, which are those of the orders too. */
export const columnWords = ({ t }: PageTexts): Readonly<Record<SortKey, string>> => ({
    name: t('Name'), type: t('Type'), cat: t('Category'), sku: t('SKU'), loc: t('Location'), qty: t('Qty'), av: t('Available'), min: t('Min'), exp: t('Expiry'),
    st: t('Status'),
});

/** How many items the list has; a filter that leaves some out also names all there are. */
const countLine = ({ t, tn, THtml }: PageTexts, { rows, total }: InventoryList, filtered: boolean): Html => html`
        <span class="il-inv-count">${filtered && rows.length !== total ? html`
            <span>${THtml('Showing <strong>{0}</strong> of <strong>{1}</strong> items', rows.length, total)}</span>` : html`
            <span>${tn(rows.length, '{0} item', '{0} items')}</span>`}${filtered && rows.length > 0 ? html`
            <a href="/Inventory">${t('Clear filters')}</a>` : ''}
        </span>`;

/** The head of the list: a form, so that a choice asks the server for the list. */
export function order({ texts }: PageContext, query: InventoryQuery, list: InventoryList): Html {
    const { t } = texts, { search, category, state, type } = query;
    const sort = sortOf(query.sort), words = columnWords(texts);
    // The order that is on now keeps its direction when something else is chosen; another one starts with the lowest value
    const options = SORT_KEYS.map((key) => html`
                <option value="${sortText(key === sort.key ? sort : { key, down: false })}"${attrs({ selected: key === sort.key ? 'selected' : null })}>${words[key]}</option>`);
    return html`
    <form method="get" id="inv-filters" class="il-inv-order">
        <input type="hidden" name="q" value="${search ?? ''}" />${state === null ? '' : html`
        <input type="hidden" name="state" value="${state}" />`}${type === null ? '' : html`
        <input type="hidden" name="type" value="${type}" />`}${countLine(texts, list, search !== null || category !== null || state !== null || type !== null)}
        <div class="il-inv-sort">${list.categories.length === 0 ? '' : html`
            <select name="category" class="form-select" aria-label="${t('Category')}" autocomplete="off" onchange="this.form.submit()">
                <option value="">${t('All Categories')}</option>${join(list.categories.map((c) => html`
                <option value="${c.id}"${attrs({ selected: c.id === category ? 'selected' : null })}>${c.name}</option>`))}
            </select>`}
            <label for="inv-sort">${t('Sort by')}</label>
            <select name="sort" id="inv-sort" class="form-select" autocomplete="off" onchange="this.form.submit()">${join(options)}
            </select>
            <a class="btn il-btn il-btn-sq" href="/Inventory${listQuery(query, { sort: sortText({ ...sort, down: !sort.down }) })}" data-keep-search
               title="${t('Reverse order')}" aria-label="${t('Reverse order')}"><i class="bi bi-arrow-${sort.down ? 'up' : 'down'}" aria-hidden="true"></i></a>
        </div>
    </form>`;
}
