// The public stock page (#65 step 8g, its look #199): a page of its own (no frame), its head from
// the parts of pages/layout/head.ts. The items marked public, grouped by category (named groups first, in the
// language's order, then the items without one), each with what is available; the time of the page, the language
// links, the pager and the footer. Switched off, it says so; with no public item, too.
import { APP_NAME, mark } from '../../pages/brand.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, join, jsonData, type Html } from '../../pages/html.ts';
import { languageScripts } from '../../pages/layout/head.ts';
import { languageLinks } from '../../pages/layout/nav.ts';
import { CONSUMABLE, KIT, REUSABLE, type ItemType } from '../../stock/items.ts';

export interface PublicItem {
    readonly name: string;
    readonly type: ItemType;
    readonly location: string | null;
    readonly available: number;
    readonly low: boolean;
    readonly categoryName: string | null;
    readonly categoryColor: string | null;
}

export interface PublicGroup {
    /** The category's name, "" for the items without one */
    readonly key: string;
    readonly items: readonly PublicItem[];
}

/**
 * GroupBy(CategoryName ?? "") in the order the groups first appear, then OrderBy(no name last).ThenBy(name) in the
 * language's order (the culture's compare of .NET; both use ICU), stable as LINQ's OrderBy.
 */
export function groupByCategory(items: readonly PublicItem[], lang: string): PublicGroup[] {
    const groups = new Map<string, PublicItem[]>();
    for (const item of items) {
        const key = item.categoryName ?? '';
        const list = groups.get(key);
        if (list === undefined) groups.set(key, [item]);
        else list.push(item);
    }
    const collator = new Intl.Collator(lang);
    return [...groups].map(([key, list]) => ({ key, items: list }))
        .sort((a, b) => (a.key === '' ? 1 : 0) - (b.key === '' ? 1 : 0) || collator.compare(a.key, b.key));
}

// The page's own style: light only, as it is shown in frames of other sites. Its colours are those of the light theme in
// css/site.css, written here as that file is not loaded; test/public-view.test.ts compares them.
const STYLE = html`<style>
    @font-face { font-family: Inter; src: url("/fonts/Inter-latin.woff2") format("woff2"); font-weight: 400 700; font-display: swap; }
    @font-face { font-family: Manrope; src: url("/fonts/Manrope-latin.woff2") format("woff2"); font-weight: 500 800; font-display: swap; }
    :root {
      --il-ground: #f4f6f9; --il-sheet: #ffffff; --il-pick: #dbe8ea; --il-line: #dbe1e6; --il-edge: #7f8b96; --il-ink: #1e2530; --il-mute: #4b5563; --il-ring: #0f5561;
      --il-ok: #146c43; --il-warn: #7a5200; --il-bad: #b02a37; --il-desk: #1e2530; --il-desk-text: #c3ccd4; --il-desk-ring: #7dbbc6;
    }
    body { font: 15px/1.45 Inter, system-ui, sans-serif; background: var(--il-ground); color: var(--il-ink); }
    :focus-visible { outline: 3px solid var(--il-ring); outline-offset: 2px; }
    h1, h2 { margin: 0; font-family: Manrope, Inter, system-ui, sans-serif; font-size: 17px; font-weight: 750; line-height: 1.2; }
    .pub-header {
      background: var(--il-desk); color: #fff; --il-ring: var(--il-desk-ring); --brand-crate: #7dbbc6; --brand-cat: #d9a76c;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; padding: 10px 24px;
    }
    .pub-brand { display: flex; align-items: center; gap: 10px; }
    .pub-updated { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; font-size: 13px; color: var(--il-desk-text); }
    main { max-width: 960px; margin: 0 auto; padding: 20px 24px 28px; }
    .section-card { background: var(--il-sheet); border: 1px solid var(--il-line); border-radius: 10px; margin-bottom: 16px; padding: 4px 8px; }
    .category-label { display: flex; align-items: center; gap: 9px; padding: 12px 12px 6px; overflow-wrap: anywhere; }
    .category-none { color: var(--il-mute); }
    .cat-swatch { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; }
    .item-row { display: flex; align-items: center; gap: 14px; min-height: 50px; padding: 6px 12px; }
    .item-row + .item-row { border-top: 1px solid var(--il-line); }
    .item-type { font-size: 18px; line-height: 1; color: var(--il-mute); }
    .item-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .item-name { font-weight: 600; }
    .item-location, .pub-footer, .pub-pager { font-size: 13px; color: var(--il-mute); }
    .qty { flex: 0 0 150px; display: flex; gap: 7px; font-size: 13.5px; font-weight: 600; font-feature-settings: "tnum"; }
    .qty-ok { color: var(--il-ok); }
    .qty-low { color: var(--il-warn); }
    .qty-zero { color: var(--il-bad); }
    .pub-pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
    .pub-pages { display: flex; align-items: center; gap: 8px; }
    .pub-pager :is(select, button) { min-width: 36px; min-height: 36px; padding: 0 8px; border: 1px solid var(--il-edge); border-radius: 6px; background: var(--il-sheet); color: var(--il-ink); font-size: 14px; }
    .pub-pager button:enabled:hover { background: var(--il-pick); border-color: var(--il-ink); }
    .pub-pager button:disabled { color: var(--il-mute); border-color: var(--il-line); }
    #pub-lbl { min-width: 40px; text-align: center; }
    #pub-lbl:empty { display: none; }
    .pub-footer { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 16px; padding-top: 20px; }
    .pub-footer span { display: inline-flex; align-items: center; gap: 6px; }
    .disabled-msg { padding: 32px 24px; text-align: center; color: var(--il-mute); }
    .disabled-msg > .bi { font-size: 40px; line-height: 1; }
    .disabled-msg h2 { margin: 16px 0 8px; color: var(--il-ink); }
    @media (max-width: 899.98px), (pointer: coarse) {
      .pub-header a { display: inline-flex; align-items: center; min-height: 44px; }
      .pub-pager :is(select, button) { min-width: 44px; min-height: 44px; font-size: 16px; }
    }
    @media (max-width: 599.98px) {
      .pub-header { padding: 6px 16px; }
      main { padding: 12px 12px 20px; }
      .item-row { gap: 10px; padding: 6px 8px; }
      .category-label { padding: 12px 8px 6px; }
      .qty { flex-basis: 118px; }
    }
  </style>`;

/** The time of the page: DateTime.UtcNow as "O" (seven digits of the second) and, for the text, as "u". */
export function stamp(now: Date): { round: string; universal: string } {
    const iso = now.toISOString();
    return { round: iso.replace(/Z$/, '0000Z'), universal: `${iso.slice(0, 10)} ${iso.slice(11, 19)}Z` };
}

// The type of an item: its icon, and its name for whoever points at it or hears the page; the footer explains the icons
function typeIcon(ctx: PageContext, type: ItemType): Html {
    const { t } = ctx.texts;
    const [icon, name] = type === REUSABLE ? ['bi-arrow-repeat', t('Reusable')] : type === CONSUMABLE ? ['bi-box', t('Consumable')] : ['bi-box-seam', t('Kit')];
    return html`<i class="bi ${icon} item-type" role="img" title="${name}"></i>`;
}

function row(ctx: PageContext, item: PublicItem): Html {
    const { t } = ctx.texts;
    const [state, icon] = item.available === 0 ? ['qty-zero', 'bi-x-circle'] : item.low ? ['qty-low', 'bi-exclamation-triangle'] : ['qty-ok', 'bi-check-circle'];
    const label = item.type === CONSUMABLE ? t('{0} in stock', item.available) : t('{0} available', item.available);
    return html`
        <div class="item-row">
          ${typeIcon(ctx, item.type)}
          <div class="item-text">
            <div class="item-name" title="${item.name}">${item.name}</div>
            ${item.location === null || item.location === '' ? '' : html`
              <div class="item-location"><i class="bi bi-geo-alt" aria-hidden="true"></i> ${item.location}</div>`}
          </div>
          <div class="qty ${state}"><i class="bi ${icon}" aria-hidden="true"></i><div>${label}${state === 'qty-low' ? html`<div>${t('Low Stock')}</div>` : ''}</div></div>
        </div>`;
}

function group(ctx: PageContext, g: PublicGroup): Html {
    const color = g.items[0]!.categoryColor;
    // The category's colour goes into the style as it is, as the .NET page wrote it
    const label = g.key === ''
        ? html`
          <span class="category-none">${ctx.texts.t('Uncategorized')}</span>`
        : html`${color === null || color === '' ? '' : html`
            <span class="cat-swatch" style="background:${color}"></span>`}
          ${g.key}`;
    return html`
    <div class="section-card">
      <h2 class="category-label">${label}
      </h2>${join(g.items.map((item) => row(ctx, item)))}
    </div>`;
}

function message(icon: string, title: string, hint: string): Html {
    return html`
  <div class="section-card disabled-msg">
    <i class="bi ${icon}" aria-hidden="true"></i>
    <h2>${title}</h2>
    <div>${hint}</div>
  </div>`;
}

function items(ctx: PageContext, list: readonly PublicItem[]): Html {
    const { t, tn } = ctx.texts;
    const legend = (type: ItemType, name: string): Html => html`
    <span>${typeIcon(ctx, type)} ${name}</span>`;
    return html`${join(groupByCategory(list, ctx.lang).map((g) => group(ctx, g)))}

  <div id="pub-pager-bar" class="pub-pager">
    <span id="pub-range"></span>
    <div class="pub-pages">
      <select id="pub-size" onchange="pubPgSz(this.value)">
        <option value="5">${t('{0} / page', 5)}</option>
        <option value="10">${t('{0} / page', 10)}</option>
        <option value="50" selected>${t('{0} / page', 50)}</option>
        <option value="100">${t('{0} / page', 100)}</option>
      </select>
      <button id="pub-prev" onclick="pubPgGo(-1)">&#8249;</button>
      <span id="pub-lbl"></span>
      <button id="pub-next" onclick="pubPgGo(1)">&#8250;</button>
    </div>
  </div>

  <div class="pub-footer">
    <span>${tn(list.length, '{0} item', '{0} items')}</span>${legend(REUSABLE, t('Reusable'))}${legend(CONSUMABLE, t('Consumable'))}${
        list.some((item) => item.type === KIT) ? legend(KIT, t('Kit')) : ''}
  </div>`;
}

/** list: null while the page is switched off. */
export function publicPage(ctx: PageContext, list: readonly PublicItem[] | null, now: Date): Html {
    const { t, THtml } = ctx.texts;
    const a = ctx.assets;
    const time = stamp(now);
    const content = list === null
        ? message('bi-eye-slash', t('Public view is not enabled.'), t('An administrator can enable it in Settings.'))
        : list.length === 0
            ? message('bi-boxes', t('No items are marked as public yet.'), t('An administrator can select items in Settings → Public View.'))
            : items(ctx, list);
    return html`<!DOCTYPE html>
<html lang="${ctx.lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${t('Inventory – Public View')}</title>
  ${languageScripts(ctx)}
  <link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" />
  <link rel="stylesheet" href="/lib/bootstrap-icons/font/bootstrap-icons.min.css" />
  ${STYLE}
</head>
<body>

<div class="pub-header">
  <h1 class="pub-brand">
    ${mark(28)}
    ${APP_NAME}
  </h1>
  <div class="pub-updated">
    <span>${THtml('Updated {0}', html`<time class="js-dt" datetime="${time.round}" data-fmt="datetime-short">${time.universal}</time>`)}</span>
    ${languageLinks(ctx, 'text-reset text-decoration-none text-nowrap')}
  </div>
</div>
<main>${content}
</main>

${jsonData('app-config', { tz: ctx.shell.tz })}
<script src="${a.asset('/js/app-config.js')}"></script>
<script src="${a.asset('/js/site.js')}"></script>
<script src="${a.asset('/js/public-view.js')}"></script>

</body>
</html>
`;
}
