// What the views of an item share: the tabs of its window, of its panel and of the edit window, and the fields that are the same when
// an item is added (modules/inventory/view/add-window.ts) and when it is edited (item-edit.ts). The ids start with the view they are
// in, by which the scripts of both find them.
import { attrs, html, join, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { field, group, input, kept, needed, remarked, slot, tick, type Attributes } from '../parts.ts';

type T = PageContext['texts']['t'];
type Place = 'view' | 'edit';
type Form = 'add' | 'edit';

export interface ItemTab {
    readonly key: string;
    readonly name: string;
    /** Hidden until the script of its module has something to show in it */
    readonly later?: boolean;
}

/** The names of the tabs; the first one is open. */
export const tabBar = (place: Place, tabs: readonly ItemTab[]): Html => html`<ul class="nav nav-tabs il-tabs" role="tablist">${join(tabs.map(({ key, name, later = false }, at) => html`
    <li${attrs({ class: later ? 'nav-item d-none' : 'nav-item', id: later ? `${place}-tab-${key}` : null, role: 'presentation' })}>
        <button class="nav-link${at === 0 ? ' active' : ''}" id="${place}-tab-${key}-btn" data-bs-toggle="tab" data-bs-target="#${place}-pane-${key}" type="button" role="tab">${name}</button>
    </li>`))}
</ul>`;

/** What a tab shows. open: of the first one. */
export const tabPane = (place: Place, key: string, inside: Html, { open = false, more = {} }: { readonly open?: boolean; readonly more?: Attributes } = {}): Html => html`
    <div${attrs({ class: open ? 'tab-pane fade show active' : 'tab-pane fade', id: `${place}-pane-${key}`, role: 'tabpanel', ...more })}>
        ${inside}
    </div>`;

/** The signs of the hazards and the signal word beside them (item-sds.js), name: how the ids start. */
export const hazardSigns = (name: string): Html => html`<span id="${name}-sds-pictograms" class="d-flex align-items-center gap-1"></span>`;
export const signalWord = (name: string): Html => html`<span id="${name}-sds-signal" class="badge d-none"></span>`;

/** A kit that lacks something: whether it may be handed out all the same. */
export const partialKit = (t: T, form: Form, look?: string): Html =>
    tick(`${form}-kit-allow-partial`, t('Allow checking out / using a partial kit when some items are short'), { asSwitch: true, look });

/** Where it belongs, with the known places to choose from; the star is shown while its category asks for one. */
export const placeField = (t: T, form: Form, hint?: string, below?: Html): Html => field(`${form}-location`,
    html`${t('Location')} <span id="${form}-location-star" class="text-danger d-none">*</span>`,
    html`${input(`${form}-location`, 'text', { placeholder: hint, list: `${form}-location-list`, autocomplete: 'off' })}
        <datalist id="${form}-location-list"></datalist>${below ?? ''}`);

/** The category, and below it the form for a new one. choice: the list, written whole for its handler. */
export const categoryFields = (t: T, form: Form, choice: Html): Html => html`${field(`${form}-category`, t('Category'), html`<div class="il-join">
            ${choice}
            <button type="button" class="btn il-btn il-btn-sq" id="${form}-new-cat-btn" title="${t('Create new category')}" aria-label="${t('Create new category')}"><i class="bi bi-plus-lg"></i></button>
        </div>`)}<div id="${form}-new-cat-form" class="il-box il-full d-none">
        ${field(`${form}-new-cat-name`, needed(t('Category name')), input(`${form}-new-cat-name`, 'text', { autocomplete: 'off' }))}
        ${group(remarked(t('Color'), t('(optional)')), html`${kept(`${form}-new-cat-color`, '')}
        ${slot(`${form}-new-cat-swatches`, 'd-flex flex-wrap gap-1')}`)}
        <div class="d-flex gap-2"><button type="button" class="btn il-btn" id="${form}-new-cat-save">${t('Create')}</button>
            <button type="button" class="btn il-btn il-btn-quiet" id="${form}-new-cat-cancel">${t('Cancel')}</button></div>
        ${slot(`${form}-new-cat-error`, 'il-err d-none', { role: 'alert' })}
    </div>`;
