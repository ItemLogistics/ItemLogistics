// The Settings page around its tab (#65 step 11): the title, the list of the tabs (pages/side-list.ts), and above the tab the
// two messages the address carries.
import type { PageContext } from '../../pages/context.ts';
import { html, type Html } from '../../pages/html.ts';
import { settingsStyle } from '../../pages/sheet.ts';
import { sideList } from '../../pages/side-list.ts';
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
            link('certificates', 'bi-shield-lock', t('Certificates')),
            link('publicview', 'bi-eye', t('Public View')),
            link('database', 'bi-database', t('Database')),
            link('notifications', 'bi-bell', t('Notifications')),
            link('modules', 'bi-puzzle', t('Modules')),
        ] }] : []),
        ...(isWriter(visitor) ? [{ title: t('Inventory'), links: [
            link('categories', 'bi-tags', t('Categories')),
            link('tags', 'bi-tag', t('Tags')),
            link('conditions', 'bi-bandaid', t('Conditions')),
            link('locations', 'bi-geo-alt', t('Locations')),
            ...(modules['numbers'] === true ? [link('numbers', 'bi-123', t('Number Templates'))] : []),
            ...(modules['maintenance'] === true ? [link('vendors', 'bi-truck', t('Vendors'))] : []),
        ] }] : []),
        { title: t('About'), links: [link('info', 'bi-info-circle', t('App Info'))] },
    ];
}

const message = (t: PageTexts['t'], kind: 'success' | 'danger', text: string | null): Html => (text === null ? html`` : html`
    <div class="alert alert-${kind} alert-dismissible fade show">
        <i class="bi ${kind === 'success' ? 'bi-check-circle' : 'bi-exclamation-triangle'}" aria-hidden="true"></i>${text}
        <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="${t('Close')}"></button>
    </div>`);

/** Everything before the tab. */
export function settingsHead(ctx: PageContext, visitor: Visitor, { tab, success, error }: NavState): Html {
    const { t } = ctx.texts;
    return html`${settingsStyle(ctx)}
<div class="il-inv-head">
    <h1 class="mb-0">${t('Settings')}</h1>
</div>

<div class="page-layout">${sideList(t('Settings'), groups(ctx.texts, visitor, ctx.modules).map(({ title, links }) => ({
        title, links: links.map((link) => ({ href: `/Settings?tab=${link.tab}`, icon: link.icon, label: link.label, active: link.tab === tab })),
    })))}
<div class="page-content il-rep il-set">${message(t, 'success', success)}${message(t, 'danger', error)}
`;
}

/** Everything after it. */
export const SETTINGS_END = html`

</div>
</div>
`;
