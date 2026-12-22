// The Settings page around its tab (#65 step 11), a 1:1 port of the first 120 lines of Index.cshtml: the title, the two
// messages the address carries, and the navigation (a select on a phone). The two list the same tabs in the same order.
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import type { PageTexts } from '../../pages/texts.ts';
import type { ModuleMap } from '../registry.ts';
import { isAdmin, isWriter } from './roles.ts';
import type { Visitor } from './types.ts';

export interface NavState {
    /** The tab the address names, also one the visitor does not get or that does not exist; null: ?tab= is empty */
    readonly tab: string | null;
    readonly success: string | null;
    readonly error: string | null;
}

interface Link {
    readonly tab: string;
    readonly icon: string;
    readonly label: string;
}
interface Group {
    /** The line over the links of the side menu; null: none */
    readonly title: string | null;
    readonly links: readonly Link[];
}

function groups({ t }: PageTexts, visitor: Visitor, modules: ModuleMap): Group[] {
    const link = (tab: string, icon: string, label: string): Link => ({ tab, icon, label });
    return [
        { title: null, links: [link('account', 'bi-person', t('Change Password'))] },
        ...(isAdmin(visitor) ? [{ title: t('ADMIN'), links: [
            link('general', 'bi-sliders', t('General')),
            link('users', 'bi-people', t('Users')),
            link('network', 'bi-diagram-3', t('Network')),
            link('publicview', 'bi-eye', t('Public View')),
            link('database', 'bi-database', t('Database')),
            link('notifications', 'bi-bell', t('Notifications')),
            link('modules', 'bi-puzzle', t('Modules')),
        ] }] : []),
        ...(isWriter(visitor) ? [{ title: t('Inventory'), links: [
            link('categories', 'bi-tags', t('Categories')),
            link('tags', 'bi-tag', t('Tags')),
            link('locations', 'bi-geo-alt', t('Locations')),
            ...(modules['numbers'] === true ? [link('numbers', 'bi-123', t('Number Templates'))] : []),
            ...(modules['maintenance'] === true ? [link('vendors', 'bi-truck', t('Vendors'))] : []),
        ] }] : []),
        { title: t('About'), links: [link('info', 'bi-info-circle', t('App Info'))] },
    ];
}

const message = (kind: 'success' | 'danger', text: string | null): Html => (text === null ? html`` : html`
    <div class="alert alert-${kind} alert-dismissible fade show">
        ${text}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    </div>`);

/** Everything before the tab. */
export function settingsHead(ctx: PageContext, visitor: Visitor, { tab, success, error }: NavState): Html {
    const shown = groups(ctx.texts, visitor, ctx.modules);
    return html`
<div class="d-flex justify-content-between align-items-center mb-4">
    <h1 class="h3 mb-0">${ctx.texts.t('Settings')}</h1>
</div>
${message('success', success)}${message('danger', error)}

<select class="form-select page-sidenav-select" onchange="location.href=this.value">${join(shown.flatMap(({ links }) => links).map((link) => html`
    <option value="/Settings?tab=${link.tab}"${attrs({ selected: link.tab === tab ? 'selected' : null })}>${link.label}</option>`))}
</select>

<div class="page-layout">
<nav class="page-sidenav">${join(shown.map(({ title, links }) => html`${title === null ? '' : html`
    <div class="page-sidenav-section">${title}</div>`}${join(links.map((link) => html`
    <a href="/Settings?tab=${link.tab}" class="nav-link ${link.tab === tab ? 'active' : ''}">
        <i class="bi ${link.icon}"></i> ${link.label}
    </a>`))}`))}
</nav>
<div class="page-content">
`;
}

/** Everything after it. */
export const SETTINGS_END = html`

</div>
</div>
`;
