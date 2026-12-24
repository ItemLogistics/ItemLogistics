// The top bar and the phone menu of a signed-in visitor's frame (_Layout.cshtml), and the language links.
// Reports and Settings are not for Staff, and Reports is there only while its module is on; the Terminal is for Admin
// and Manager only.
import { LANGUAGES } from '../../modules/texts/catalog.ts';
import { APP_NAME, mark } from '../brand.ts';
import { html, join, type Html } from '../html.ts';
import { isInRole, type PageContext } from '../context.ts';
import { FIELD_NAME, mask } from '../../signin/csrf.ts';
import { frameFlags } from './flags.ts';

/** The name each language shows itself by (Texts.Languages). */
export const LANGUAGE_NAMES: Readonly<Record<string, string>> = { en: 'English', de: 'Deutsch' };

/** One link per other language, back to the page the shell context names; cssClass is the links' class. */
export function languageLinks(ctx: PageContext, cssClass: string): Html {
    return join(LANGUAGES.filter((code) => code !== ctx.lang).map((code) => html`
    <a class="${cssClass}" href="/language/${code}?returnUrl=${ctx.shell.returnUrl}"
       lang="${code}" hreflang="${code}"><i class="bi bi-translate me-2"></i>${LANGUAGE_NAMES[code] ?? code}</a>`));
}

/** The class of a link of the bar: "topnav-link active" on the page itself, as Razor wrote it. */
const activeClass = (active: string | null, page: string): string => (active === page ? 'active' : '');

/** The masked token of a form (the form tag helper writes it last in the form): the sign-out here, /Account's. */
export function tokenField(raw: Uint8Array | null): Html {
    return html`<input name="${FIELD_NAME}" type="hidden" value="${raw === null ? '' : mask(raw)}">`;
}

/** From <div id="app-wrapper"> to the opening <main> of a signed-in visitor's frame. */
export function nav(ctx: PageContext, active: string | null, raw: Uint8Array | null): Html {
    const { t } = ctx.texts;
    const user = ctx.shell.user!;
    const update = ctx.shell.update;
    const notStaff = !isInRole(ctx, 'Staff');
    const reports = frameFlags(ctx).reportsOn;
    const terminal = isInRole(ctx, 'Admin') || isInRole(ctx, 'Manager');
    return html`
    <div id="app-wrapper">
        <header id="topnav">
            <a href="/" class="topnav-brand">
                ${mark(28)}
                <span>${APP_NAME}</span>
            </a>
            <div id="topnav-links">
                <a href="/" class="topnav-link ${activeClass(active, 'Dashboard')}">
                    <i class="bi bi-speedometer2"></i> ${t('Dashboard')}
                </a>
                <a href="/Inventory" class="topnav-link ${activeClass(active, 'Inventory')}">
                    <i class="bi bi-boxes"></i> ${t('Inventory')}
                </a>
                <a href="/Clients" class="topnav-link ${activeClass(active, 'Clients')}">
                    <i class="bi bi-people"></i> ${t('Clients')}
                </a>
                ${notStaff ? html`${reports ? html`
                    <a href="/Reports" class="topnav-link ${activeClass(active, 'Reports')}">
                        <i class="bi bi-bar-chart"></i> ${t('Reports')}
                    </a>` : ''}
                    <a href="/Settings" class="topnav-link ${activeClass(active, 'Settings')}">
                        <i class="bi bi-sliders"></i> ${t('Settings')}
                    </a>` : ''}
            </div>
            <div class="topnav-sep"></div>
            ${update === null ? '' : html`
                <a href="${update.url}" target="_blank" class="topnav-btn text-decoration-none"
                   style="color:var(--il-desk-ring); font-size:.8rem; display:flex; align-items:center; gap:.3rem;" title="${t('v{0} available', update.version)}">
                    <i class="bi bi-arrow-up-circle-fill"></i>
                    <span class="d-none d-lg-inline">v${update.version}</span>
                </a>`}
            <a href="/UserGuide" class="topnav-btn ${activeClass(active, 'UserGuide')}" title="${t('User Guide')}" style="text-decoration:none; display:flex; align-items:center;">
                <i class="bi bi-book"></i>
            </a>
            <button id="theme-toggle" class="topnav-btn" onclick="toggleTheme()" title="${t('Toggle theme')}">
                <i id="theme-icon" class="bi bi-moon"></i>
            </button>
            <div class="topnav-divider"></div>
            ${terminal ? html`
                <a href="/Terminal" class="topnav-btn text-decoration-none" title="${t('Terminal (touch checkout)')}">
                    <i class="bi bi-tablet-landscape"></i>
                </a>` : ''}
            <button class="topnav-btn" onclick="quickScan()" title="${t('Quick Scan')}">
                <i class="bi bi-upc-scan"></i>
            </button>
            <div class="topnav-divider"></div>
            <div class="dropdown">
                <button class="topnav-btn dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false" title="${t('User menu')}">
                    <i class="bi bi-person-circle"></i>
                </button>
                <ul class="dropdown-menu dropdown-menu-end">
                    <li><span class="dropdown-header">${user.displayName}</span></li>
                    <li><hr class="dropdown-divider"></li>
                    <li><a class="dropdown-item" href="/Account"><i class="bi bi-person me-2"></i>${t('My Account')}</a></li>
                    <li id="install-app-entry" hidden><button type="button" class="dropdown-item" onclick="installApp()"><i class="bi bi-phone me-2"></i>${t('Install as app')}</button></li>
                    <li>${languageLinks(ctx, 'dropdown-item')}</li>
                    <li><form method="post" action="/Auth/Logout" class="d-inline w-100">
                        <button type="submit" class="dropdown-item w-100 text-start"><i class="bi bi-box-arrow-left me-2"></i>${t('Logout')}</button>
                    ${tokenField(raw)}</form></li>
                </ul>
            </div>
            <button id="topnav-toggle" aria-label="${t('Open menu')}" onclick="toggleMobileNav()">
                <i class="bi bi-list"></i>
            </button>
        </header>

        <div id="mobile-nav">
            <a href="/" class="${activeClass(active, 'Dashboard')}">
                <i class="bi bi-speedometer2"></i> ${t('Dashboard')}
            </a>
            <a href="/Inventory" class="${activeClass(active, 'Inventory')}">
                <i class="bi bi-boxes"></i> ${t('Inventory')}
            </a>
            <a href="/Clients" class="${activeClass(active, 'Clients')}">
                <i class="bi bi-people"></i> ${t('Clients')}
            </a>
            ${notStaff ? html`${reports ? html`
                <a href="/Reports" class="${activeClass(active, 'Reports')}">
                    <i class="bi bi-bar-chart"></i> ${t('Reports')}
                </a>` : ''}
                <a href="/Settings" class="${activeClass(active, 'Settings')}">
                    <i class="bi bi-sliders"></i> ${t('Settings')}
                </a>` : ''}
            <a href="/UserGuide" class="${activeClass(active, 'UserGuide')}">
                <i class="bi bi-book"></i> ${t('User Guide')}
            </a>
            ${terminal ? html`
                <a href="/Terminal">
                    <i class="bi bi-tablet-landscape"></i> ${t('Terminal')}
                </a>` : ''}
            <a href="#" onclick="toggleMobileNav(); quickScan(); return false;">
                <i class="bi bi-upc-scan"></i> ${t('Quick Scan')}
            </a>
            <a href="#" onclick="toggleTheme(); return false;">
                <i id="mobile-theme-icon" class="bi bi-moon"></i> ${t('Toggle theme')}
            </a>
            ${languageLinks(ctx, '')}
        </div>

        <div id="content-wrapper">
            <main class="flex-grow-1 p-3 p-md-4">`;
}
