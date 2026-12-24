// The frame of a signed-in visitor up to 899px: the bar at the bottom with the pages used most and the scan button, and the
// menu (#menuModal) with everything else the desk shows on a wider screen. The entries of the account stand once on a page,
// in the desk (nav.ts); phone-bar.js moves them into #menu-account.
import { APP_NAME } from '../brand.ts';
import type { PageContext } from '../context.ts';
import { html, type Html } from '../html.ts';
import type { Active } from './index.ts';
import { pageLinks, toolLinks } from './nav.ts';

/** The bar: after #content-wrapper, so that nothing of the page lies under it. */
export function phoneBar(ctx: PageContext, active: Active | null): Html {
    const { t } = ctx.texts;
    const update = ctx.shell.update;
    const pages = pageLinks(ctx, active, 'phone-bar-item');
    return html`
        <nav id="phone-bar" aria-label="${t('Menu')}">
            ${pages.dashboard}
            ${pages.inventory}
            <button type="button" class="phone-bar-item phone-bar-scan" onclick="quickScan()"><i class="bi bi-upc-scan"></i> ${t('Scan')}</button>
            ${pages.clients}
            <button type="button" class="phone-bar-item" data-bs-toggle="modal" data-bs-target="#menuModal"><i class="bi bi-list"></i> ${t('Menu')}${update === null ? '' : html`
                <span class="phone-bar-dot"><span class="visually-hidden">${t('v{0} available', update.version)}</span></span>`}</button>
        </nav>`;
}

export function menuModal(ctx: PageContext, active: Active | null): Html {
    const { t } = ctx.texts;
    const pages = pageLinks(ctx, active, 'menu-item'), tools = toolLinks(ctx, active, 'menu-item');
    return html`
<div class="modal fade" id="menuModal" tabindex="-1" aria-labelledby="menu-title" aria-hidden="true">
  <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
    <div class="modal-content">
      <div class="modal-header">
        <h5 class="modal-title" id="menu-title">${t('Menu')}</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
      </div>
      <div class="modal-body">
        ${tools.update}
        ${pages.reports}
        ${pages.settings}
        ${tools.terminal}
        ${tools.guide}
        <div id="menu-account"></div>
      </div>
      <footer class="modal-footer">${APP_NAME} &copy; ${ctx.shell.year}</footer>
    </div>
  </div>
</div>`;
}
