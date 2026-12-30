// The frame after the page's body (_Layout.cshtml from </main>): the footer, the key bar and the phone bar of a signed-in visitor, then for everybody
// the toasts, what the scripts read (app-config) and the frame's scripts, then for a signed-in visitor the second token,
// the windows every page opens and their scripts, up to scanner.js. The page's own Scripts part follows it.
import { COPYRIGHT_HOLDER } from '../brand.ts';
import { html, jsonData, type Html } from '../html.ts';
import type { PageContext } from '../context.ts';
import { mask } from '../../signin/csrf.ts';
import { pwaScript } from './head.ts';
import type { Active, Page } from './index.ts';
import { installApp } from './install-app.ts';
import { itemWindow } from './item-detail.ts';
import { itemEdit } from './item-edit.ts';
import { keyBar } from './keys.ts';
import { menuModal, phoneBar } from './phone-bar.ts';
import { scanModals } from './scan-modals.ts';
import { frameFlags, type FrameFlags } from './flags.ts';

/** From </main> to the end of #app-wrapper of a signed-in visitor's frame. */
function footer(ctx: PageContext, active: Active | null): Html {
    return html`</main>
            <footer class="py-2 px-4 text-muted small border-top">&copy; ${ctx.shell.year} ${COPYRIGHT_HOLDER}</footer>
        </div>${keyBar(ctx, active)}
${phoneBar(ctx, active)}
    </div>
`;
}

/** The name of the additional number of a piece (#457) for the scripts, only while its module is on. */
export const assetNumberValue = ({ assetNumber }: PageContext): { assetNumber?: string } => (assetNumber === null ? {} : { assetNumber });

/** The same for the contracts of the clients (#461). */
export const servicesValue = ({ services }: PageContext): { services?: { all: string; one: string } } => (services === null ? {} : { services: { ...services } });

/** What app-config.js puts on window: the display zone for everybody; signed in also the roles' write right, the modules, the currency and the names an admin can choose. */
function appConfig(ctx: PageContext, flags: FrameFlags): Html {
    return ctx.shell.user === null
        ? jsonData('app-config', { tz: ctx.shell.tz })
        : jsonData('app-config', { tz: ctx.shell.tz, canManage: flags.canWrite, modules: { ...ctx.modules }, currency: ctx.currency, ...assetNumberValue(ctx), ...servicesValue(ctx) });
}

/** The windows and scripts of a signed-in visitor's frame, after pwa.js. */
function signedInTail(ctx: PageContext, { active, itemPanel }: Page, flags: FrameFlags, raw: Uint8Array | null): Html {
    const a = ctx.assets;
    return html`
    <input type="hidden" id="af-token" value="${raw === null ? '' : mask(raw)}">
    ${menuModal(ctx, active)}
    <script src="${a.asset('/js/phone-bar.js')}"></script>
    ${installApp(ctx)}
    ${itemPanel === true ? '' : itemWindow(ctx, flags)}
    <script src="${a.asset('/js/tag-input.js')}"></script>
    ${flags.numbersOn ? html`<script src="${a.asset('/js/own-number.js')}"></script>` : ''}
    <script src="${a.asset('/js/client-pick.js')}"></script>
    <script src="${a.asset('/js/kept-client.js')}"></script>${ctx.services !== null && flags.canBookList ? html`
    <script src="${a.asset('/js/service-pick.js')}"></script>
    <script src="${a.asset('/js/service-link.js')}"></script>` : ''}
    <script src="${a.asset('/js/item-level.js')}"></script>
    <script src="${a.asset('/js/check-in-undo.js')}"></script>
    <script src="${a.asset('/js/inventory-book.js')}"></script>
    <script src="${a.asset('/js/inventory-edit.js')}"></script>
    <script src="${a.asset('/js/inventory-detail.js')}"></script>
    <script src="${a.asset('/js/item-panel.js')}"></script>
    ${ctx.modules['kits'] === true ? html`<script src="${a.asset('/js/item-kits.js')}"></script>` : ''}
    ${ctx.modules['sds'] === true ? html`<script src="${a.asset('/js/item-sds.js')}"></script>` : ''}
    ${ctx.modules['cost'] === true ? html`<script src="${a.asset('/js/item-cost.js')}"></script>` : ''}
    ${ctx.modules['maintenance'] === true ? html`<script src="${a.asset('/js/item-maintenance.js')}"></script>` : ''}
    ${ctx.modules['jobs'] === true ? html`<script src="${a.asset('/js/item-jobs.js')}"></script>` : ''}
    ${flags.itemHistory ? html`<script src="${a.asset('/js/item-audit.js')}"></script>
    ` : ''}<script src="${a.asset('/js/item-units.js')}"></script>
    ${itemEdit(ctx, flags)}
    <script src="${a.asset('/js/upc-lookup.js')}"></script>
    ${scanModals(ctx, flags)}
    <script src="${a.asset('/js/barcode-scanner.js')}"></script>
    <script src="${a.asset('/js/location-card.js')}"></script>
    <script src="${a.asset('/js/parts-card.js')}"></script>
    <script src="${a.asset('/js/box-card.js')}"></script>
    <script src="${a.asset('/js/unit-card.js')}"></script>${ctx.modules['software'] === true ? html`
    <script src="${a.asset('/js/unit-software.js')}"></script>` : ''}${ctx.modules['seals'] === true ? html`
    <script src="${a.asset('/js/seal-ask.js')}"></script>
    <script src="${a.asset('/js/unit-seal.js')}"></script>` : ''}
    <script src="${a.asset('/js/write-off.js')}"></script>
    ${flags.canBookList ? html`
        <script src="${a.asset('/js/scan-pieces.js')}"></script>
        <script src="${a.asset('/js/scan-machines.js')}"></script>
        <script src="${a.asset('/js/scan-list-core.js')}"></script>
        <script src="${a.asset('/js/scan-sending.js')}"></script>
        <script src="${a.asset('/js/scan-list.js')}"></script>
        <script src="${a.asset('/js/scan-keys.js')}"></script>
        <script src="${a.asset('/js/scan-feedback.js')}"></script>
        <script src="${a.asset('/js/scan-messages.js')}"></script>
        <script src="${a.asset('/js/scan-camera.js')}"></script>
        <script src="${a.asset('/js/scan-several.js')}"></script>${ctx.modules['machines'] === true ? html`
        <script src="${a.asset('/js/install.js')}"></script>
        <script src="${a.asset('/js/machine-form.js')}"></script>` : ''}${ctx.modules['scan-views'] === true ? html`
        <script src="${a.asset('/js/scan-views.js')}"></script>
        <script src="${a.asset('/js/scan-lines.js')}"></script>
        <script src="${a.asset('/js/scan-out.js')}"></script>
        <script src="${a.asset('/js/scan-in.js')}"></script>
        <script src="${a.asset('/js/scan-review.js')}"></script>
        <script src="${a.asset('/js/scan-parts.js')}"></script>
        <script src="${a.asset('/js/scan-switch.js')}"></script>` : ''}${ctx.modules['seals'] === true ? html`
        <script src="${a.asset('/js/scan-seal.js')}"></script>` : ''}` : ''}
    ${ctx.modules['search'] === true ? html`<script src="${a.asset('/js/search-text.js')}"></script>` : ''}
    <script src="${a.asset('/js/desk-field.js')}"></script>
    <script src="${a.asset('/js/desk-scan.js')}"></script>
    <script src="${a.asset('/js/desk-keys.js')}"></script>
    <script src="${a.asset('/js/scanner-item.js')}"></script>
    <script src="${a.asset('/js/scanner-book.js')}"></script>
    <script src="${a.asset('/js/scanner-add.js')}"></script>
    <script src="${a.asset('/js/scanner.js')}"></script>
`;
}

/** From </main> through scanner.js (signed in) or pwa.js (anonymous). raw: the sign-in's token for #af-token. */
export function tail(ctx: PageContext, page: Page, raw: Uint8Array | null): Html {
    const a = ctx.assets;
    const flags = frameFlags(ctx);
    const signed = ctx.shell.user !== null;
    return html`${signed ? footer(ctx, page.active) : html`</main>
`}<div id="toast-container" class="position-fixed bottom-0 end-0 p-3" style="z-index:1200"></div>
${appConfig(ctx, flags)}
<script src="/lib/bootstrap/js/bootstrap.bundle.min.js"></script>
<script src="${a.asset('/js/app-config.js')}"></script>
<script src="${a.asset('/js/site.js')}"></script>
${pwaScript(ctx)}
${signed ? signedInTail(ctx, page, flags, raw) : ''}`;
}
