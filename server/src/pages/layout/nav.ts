// The desk of a signed-in visitor's frame: first the mark, the name, the field to scan and search (desk.ts) and the tools, below them
// the pages. phone-bar.ts has what stands in its place up to 899px. Reports and Settings are not for Staff, and Reports is
// there only while its module is on; the Terminal is not for Viewers.
import { LANGUAGES } from '../../modules/texts/catalog.ts';
import { APP_NAME, mark } from '../brand.ts';
import { html, join, type Html } from '../html.ts';
import { isInRole, type PageContext } from '../context.ts';
import { FIELD_NAME, mask } from '../../signin/csrf.ts';
import { deskField, keptClient } from './desk.ts';
import { frameFlags } from './flags.ts';
import type { Active, Page } from './index.ts';

/** The name each language shows itself by (Texts.Languages). */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = { en: 'English', de: 'Deutsch' };

/** One link per other language, back to the page the shell context names; cssClass is the links' class. */
export function languageLinks(ctx: PageContext, cssClass: string): Html {
    return join(LANGUAGES.filter((code) => code !== ctx.lang).map((code) => html`
    <a class="${cssClass}" href="/language/${code}?returnUrl=${ctx.shell.returnUrl}"
       lang="${code}" hreflang="${code}"><i class="bi bi-translate me-2"></i>${LANGUAGE_NAMES[code] ?? code}</a>`));
}

/** The masked token of a form (the form tag helper writes it last in the form): the sign-out here, /Account's. */
export function tokenField(raw: Uint8Array | null): Html {
    return html`<input name="${FIELD_NAME}" type="hidden" value="${raw === null ? '' : mask(raw)}">`;
}

/** The class of a link of the frame; the one of the open page is "active", and a screen reader hears that it is the open one. */
const link = (cssClass: string, open: boolean): Html => html`class="${cssClass}${open ? ' active' : ''}"${open ? html` aria-current="page"` : ''}`;

export interface PageLinks { readonly dashboard: Html; readonly inventory: Html; readonly clients: Html; readonly orders: Html; readonly services: Html; readonly software: Html; readonly reports: Html; readonly settings: Html }

/** The links to the pages, for the desk, the phone bar and its menu; one the visitor may not use, or whose module is off, is empty. */
export function pageLinks(ctx: PageContext, active: Active | null, cssClass: string): PageLinks {
    const { t } = ctx.texts;
    const to = (page: Active): Html => link(cssClass, active === page);
    const none = html``, notStaff = !isInRole(ctx, 'Staff');
    return {
        dashboard: html`<a href="/" ${to('Dashboard')}><i class="bi bi-speedometer2"></i> ${t('Dashboard')}</a>`,
        inventory: html`<a href="/Inventory" ${to('Inventory')}><i class="bi bi-boxes"></i> ${t('Inventory')}</a>`,
        clients: html`<a href="/Clients" ${to('Clients')}><i class="bi bi-people"></i> ${t('Clients')}</a>`,
        orders: ctx.ordersShown ? html`<a href="/Orders" ${to('Orders')}><i class="bi bi-bag-check"></i> ${t('Prepared Orders')}</a>` : none,
        // An admin can have chosen a long name: the desk cuts it off (frame.css)
        services: ctx.services !== null ? html`<a href="/Services" ${to('Services')} title="${ctx.services.all}"><i class="bi bi-file-earmark-text"></i> <span class="nav-name">${ctx.services.all}</span></a>` : none,
        software: ctx.modules['software'] === true ? html`<a href="/Software" ${to('Software')}><i class="bi bi-pc-display"></i> ${t('Software')}</a>` : none,
        reports: notStaff && frameFlags(ctx).reportsOn ? html`<a href="/Reports" ${to('Reports')}><i class="bi bi-bar-chart"></i> ${t('Reports')}</a>` : none,
        settings: notStaff ? html`<a href="/Settings" ${to('Settings')}><i class="bi bi-sliders"></i> ${t('Settings')}</a>` : none,
    };
}

/** The roles of the page /Terminal (routes/table.ts). */
const mayUseTerminal = (ctx: PageContext): boolean => ['Admin', 'Manager', 'Staff'].some((role) => isInRole(ctx, role));

/** What the desk shows as icons, with its words for the menu of a phone. */
export function toolLinks(ctx: PageContext, active: Active | null, cssClass: string): { readonly guide: Html; readonly terminal: Html } {
    const { t } = ctx.texts;
    return {
        guide: html`<a href="/UserGuide" ${link(cssClass, active === 'UserGuide')}><i class="bi bi-book"></i> ${t('User Guide')}</a>`,
        terminal: mayUseTerminal(ctx) ? html`<a href="/Terminal" class="${cssClass}"><i class="bi bi-tablet-landscape"></i> ${t('Terminal')}</a>` : html``,
    };
}

/** The entries of the account. They stand here once on a page; phone-bar.js moves them into the menu of a phone. */
function userMenu(ctx: PageContext, raw: Uint8Array | null): Html {
    const { t } = ctx.texts;
    return html`<ul id="user-menu" class="dropdown-menu dropdown-menu-end">
                        <li><span class="dropdown-header">${ctx.shell.user!.displayName}</span></li>
                        <li><hr class="dropdown-divider"></li>
                        <li><a class="dropdown-item" href="/Account"><i class="bi bi-person me-2"></i>${t('My Account')}</a></li>
                        <li><button type="button" id="theme-toggle" class="dropdown-item" onclick="toggleTheme()"><i id="theme-icon" class="bi bi-moon me-2"></i>${t('Toggle theme')}</button></li>
                        <li id="install-app-entry" hidden><button type="button" class="dropdown-item" onclick="installApp()"><i class="bi bi-phone me-2"></i>${t('Install as app')}</button></li>
                        <li>${languageLinks(ctx, 'dropdown-item')}</li>
                        <li><form method="post" action="/Auth/Logout" class="d-inline w-100">
                            <button type="submit" class="dropdown-item w-100 text-start"><i class="bi bi-box-arrow-left me-2"></i>${t('Logout')}</button>
                        ${tokenField(raw)}</form></li>
                    </ul>`;
}

/** From <div id="app-wrapper"> to the opening <main> of a signed-in visitor's frame. */
export function nav(ctx: PageContext, { active, search = null }: Page, raw: Uint8Array | null): Html {
    const { t } = ctx.texts;
    const pages = pageLinks(ctx, active, 'topnav-link');
    return html`
    <div id="app-wrapper">
        <a href="#main" class="skip-link no-print">${t('Skip to content')}</a>
        <header id="topnav">
            <div class="desk-lead">
                <a href="/" class="topnav-brand">
                    ${mark(42)}
                    <span>${APP_NAME}</span>
                </a>
                ${deskField(ctx, search)}
                <div class="desk-tools">
                    <a href="/UserGuide" ${link('topnav-btn', active === 'UserGuide')} title="${t('User Guide')}"><i class="bi bi-book"></i></a>
                    ${mayUseTerminal(ctx) ? html`
                    <a href="/Terminal" class="topnav-btn" title="${t('Terminal (touch checkout)')}"><i class="bi bi-tablet-landscape"></i></a>` : ''}
                    <div class="dropdown">
                        <button class="topnav-btn dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false" title="${t('User menu')}">
                            <i class="bi bi-person-circle"></i>
                        </button>
                        ${userMenu(ctx, raw)}
                    </div>
                </div>
            </div>
            <nav id="topnav-links" aria-label="${t('Menu')}">
                ${pages.dashboard}
                ${pages.inventory}
                ${pages.clients}
                ${pages.orders}
                ${pages.services}
                ${pages.software}
                ${pages.reports}
                ${pages.settings}
            </nav>${keptClient(ctx)}
        </header>

        <div id="content-wrapper">
            <main id="main" tabindex="-1" class="flex-grow-1 p-3 p-md-4">`;
}
