// The public stock page, a 1:1 port of Public/Index.cshtml (#65 step 8g): a page of its own (no frame), its head from
// the parts of pages/layout/head.ts. The items marked public, grouped by category (named groups first, in the
// language's order, then the items without one), each with what is available; the time of the page, the language
// links, the pager and the footer. Switched off, it says so; with no public item, too.
import type { PageContext } from '../../pages/context.ts';
import { html, join, jsonData, type Html } from '../../pages/html.ts';
import { languageScripts } from '../../pages/layout/head.ts';
import { languageLinks } from '../../pages/layout/nav.ts';
import { REUSABLE, type ItemType } from '../../stock/items.ts';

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

// The page's own style, as Public/Index.cshtml writes it
const STYLE = html`<style>
    body { font-size: 14px; background: #f8fafc; }
    .pub-header {
      background: #1e2530; color: #fff;
      padding: .65rem 1.25rem;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: .25rem .75rem;
    }
    .pub-brand { font-weight: 700; font-size: .95rem; display: flex; align-items: center; gap: .5rem; }
    .pub-badge-box {
      width: 26px; height: 26px; border-radius: 6px; background: #2563eb;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: .7rem; font-weight: 800; color: #fff; flex-shrink: 0;
    }
    .pub-updated { font-size: .75rem; color: #94a3b8; }
    .category-label {
      font-size: .7rem; font-weight: 700; text-transform: uppercase;
      letter-spacing: .06em; color: #64748b; padding: .4rem .75rem .2rem;
    }
    .item-row { padding: .55rem .75rem; border-bottom: 1px solid #e2e8f0; display: flex; align-items: center; gap: .6rem; }
    .item-row:last-child { border-bottom: none; }
    .item-name { font-weight: 600; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .item-location { font-size: .75rem; color: #94a3b8; }
    .qty-pill {
      font-size: .75rem; font-weight: 700; padding: .2rem .55rem;
      border-radius: 99px; white-space: nowrap; flex-shrink: 0;
    }
    .qty-ok   { background: #dcfce7; color: #166534; }
    .qty-low  { background: #fef9c3; color: #854d0e; }
    .qty-zero { background: #fee2e2; color: #991b1b; }
    .type-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .type-reusable   { background: #2563eb; }
    .type-consumable { background: #16a34a; }
    .cat-swatch { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
    .pub-footer { font-size: .7rem; color: #94a3b8; text-align: center; padding: .6rem; }
    .pub-footer a { color: #94a3b8; }
    .disabled-msg {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      min-height: 200px; text-align: center; color: #64748b; padding: 2rem;
    }
    .section-card { background: #fff; border-radius: 8px; border: 1px solid #e2e8f0; margin: .75rem; overflow: hidden; }
  </style>`;

/** The time of the page: DateTime.UtcNow as "O" (seven digits of the second) and, for the text, as "u". */
export function stamp(now: Date): { round: string; universal: string } {
    const iso = now.toISOString();
    return { round: iso.replace(/Z$/, '0000Z'), universal: `${iso.slice(0, 10)} ${iso.slice(11, 19)}Z` };
}

function typeTitle(ctx: PageContext, type: ItemType): string {
    const { t } = ctx.texts;
    // T(item.ItemType.ToString()): the enum's names
    return type === REUSABLE ? t('Reusable') : type === 0 ? t('Consumable') : t('Kit');
}

function row(ctx: PageContext, item: PublicItem): Html {
    const { t } = ctx.texts;
    const qtyClass = item.available === 0 ? 'qty-zero' : item.low ? 'qty-low' : 'qty-ok';
    const label = item.type === REUSABLE ? t('{0} available', item.available) : t('{0} in stock', item.available);
    return html`
        <div class="item-row">
          <span class="type-dot ${item.type === REUSABLE ? 'type-reusable' : 'type-consumable'}"
                title="${typeTitle(ctx, item.type)}"></span>
          <div class="flex-grow-1" style="min-width:0">
            <div class="item-name" title="${item.name}">${item.name}</div>
            ${item.location === null || item.location === '' ? '' : html`
              <div class="item-location"><i class="bi bi-geo-alt"></i> ${item.location}</div>`}
          </div>
          <span class="qty-pill ${qtyClass}">${label}</span>
        </div>`;
}

function group(ctx: PageContext, g: PublicGroup): Html {
    const color = g.items[0]!.categoryColor;
    // The category's colour goes into the style as it is, as the .NET page wrote it
    const label = g.key === ''
        ? html`
          <span style="color:#cbd5e1">${ctx.texts.t('Uncategorized')}</span>`
        : html`${color === null || color === '' ? '' : html`
            <span class="cat-swatch" style="background:${color}"></span>`}
          ${g.key}`;
    return html`
    <div class="section-card">
      <div class="category-label d-flex align-items-center gap-1">${label}
      </div>${join(g.items.map((item) => row(ctx, item)))}
    </div>`;
}

function message(icon: string, title: string, hint: string): Html {
    return html`
  <div class="disabled-msg">
    <i class="bi ${icon} fs-1 mb-2 opacity-25"></i>
    <div class="fw-semibold">${title}</div>
    <div class="small mt-1">${hint}</div>
  </div>`;
}

function items(ctx: PageContext, list: readonly PublicItem[]): Html {
    const { t, tn } = ctx.texts;
    return html`${join(groupByCategory(list, ctx.lang).map((g) => group(ctx, g)))}

  <div id="pub-pager-bar" style="display:flex;flex-wrap:wrap;gap:.35rem;align-items:center;justify-content:space-between;padding:.5rem .75rem;font-size:.75rem;color:#64748b;border-top:1px solid #e2e8f0;margin:.75rem;background:#fff;border-radius:6px;">
    <span id="pub-range"></span>
    <div style="display:flex;align-items:center;gap:.35rem;">
      <select id="pub-size" style="font-size:.75rem;padding:.15rem .3rem;border:1px solid #cbd5e1;border-radius:4px;background:#fff;" onchange="pubPgSz(this.value)">
        <option value="5">${t('{0} / page', 5)}</option>
        <option value="10">${t('{0} / page', 10)}</option>
        <option value="50" selected>${t('{0} / page', 50)}</option>
        <option value="100">${t('{0} / page', 100)}</option>
      </select>
      <button id="pub-prev" onclick="pubPgGo(-1)" style="border:1px solid #cbd5e1;background:#fff;border-radius:4px;padding:.1rem .45rem;cursor:pointer;font-size:.9rem;">&#8249;</button>
      <span id="pub-lbl" style="min-width:40px;text-align:center;"></span>
      <button id="pub-next" onclick="pubPgGo(1)"  style="border:1px solid #cbd5e1;background:#fff;border-radius:4px;padding:.1rem .45rem;cursor:pointer;font-size:.9rem;">&#8250;</button>
    </div>
  </div>

  <div class="pub-footer">
    <span class="me-1">${tn(list.length, '{0} item', '{0} items')}</span>
    &middot;
    <span class="mx-1">
      <span class="type-dot type-reusable d-inline-block" style="width:7px;height:7px;border-radius:50%;vertical-align:middle"></span> ${t('Reusable')}
    </span>
    <span class="mx-1">
      <span class="type-dot type-consumable d-inline-block" style="width:7px;height:7px;border-radius:50%;vertical-align:middle"></span> ${t('Consumable')}
    </span>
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
  <div class="pub-brand flex-shrink-0">
    <span class="pub-badge-box">IS</span>
    Inventory Store
  </div>
  <span class="pub-updated text-end">
    ${THtml('Updated {0}', html`<time class="js-dt" datetime="${time.round}" data-fmt="datetime-short">${time.universal}</time>`)}
    ${languageLinks(ctx, 'text-reset text-decoration-none text-nowrap ms-2')}
  </span>
</div>
${content}

${jsonData('app-config', { tz: ctx.shell.tz })}
<script src="${a.asset('/js/app-config.js')}"></script>
<script src="${a.asset('/js/site.js')}"></script>
<script src="${a.asset('/js/public-view.js')}"></script>

</body>
</html>
`;
}
