// The user guide in English, chapter "Users" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

// The address of the sample is a value: the tests of the source look for addresses straight after src= (pages-lint.test.ts)
const HOST = 'http://YOUR_HOST';

export const people: ChapterText<'people'> = {
    title: 'Users',
    users: {
        title: 'User Management',
        body: (g) => html`
<p>Go to ${g.path('Settings', 'Users')} (Admin only).</p>

${g.part(null, 'Creating users')}
<p>Click ${g.w('Add User')} and fill in the username, optional name/email, password, and role.</p>

${g.part(null, 'Editing users')}
<p>Click the pencil icon on any user row. You can change their name, email, role, and password. Leave the password field blank to keep the existing password.</p>

${g.part(null, 'Suspending and deleting users')}
<p>Click the pause icon to suspend a user - suspended users cannot log in but their history is preserved. Click the play icon to reactivate. Click the trash icon to permanently delete a user.</p>
<p>Admins can suspend or delete <em>other</em> admins. You cannot suspend or delete your own account - the suspend and delete buttons are hidden on your own row as a safeguard against accidental lockout.</p>

${g.part(null, 'Roles')}
${g.table(['Role', 'Can do'], [
    [g.w('Admin'), 'Everything - manage users, settings, categories, database backup/restore, and all inventory operations'],
    [g.w('Manager'), 'All inventory operations (checkout, consume, restock, add/edit/delete items, manage categories); run all reports; cannot manage users, remote access, or database settings'],
    [g.w('Staff'), html`Can check out, check in, consume stock, move items to another location and use check places, in the app and on the ${g.see('terminal', g.w('Terminal'))}, but cannot restock, add/edit/delete items, or open the reports or settings.`],
    [g.w('Viewer'), 'View inventory and reports only. Can see item details and active checkouts but cannot check out, consume, edit, delete, or import items.'],
])}`,
    },
    roles: {
        title: 'Role Reference',
        body: (g) => html`
${g.table(['Action', 'Admin', 'Manager', 'Staff', 'Viewer'], [
    ['View inventory', g.yes, g.yes, g.yes, g.yes],
    ['View reports', g.yes, g.yes, g.no, g.yes],
    ['View the Valuation and Forecast reports', g.yes, g.yes, g.no, g.no],
    ['Export CSV from Reports', g.yes, g.yes, g.no, g.yes],
    ['Export the checkouts of a client (CSV)', g.yes, g.yes, g.yes, g.yes],
    ['Check out / check in items', g.yes, g.yes, g.yes, g.no],
    ['Consume stock', g.yes, g.yes, g.yes, g.no],
    ['Move items, put them into check and release them by scanning', g.yes, g.yes, g.yes, g.no],
    ['Restock items', g.yes, g.yes, g.no, g.no],
    ['Add / edit / delete items', g.yes, g.yes, g.no, g.no],
    ['Enter, change and remove serial numbers', g.yes, g.yes, g.no, g.no],
    ['Import CSV', g.yes, g.yes, g.no, g.no],
    ['Manage categories & locations', g.yes, g.yes, g.no, g.no],
    ['Manage users', g.yes, g.no, g.no, g.no],
    ['Configure HTTPS / TLS (automatic or uploaded certificate)', g.yes, g.no, g.no, g.no],
    ['Configure push and email notifications', g.yes, g.no, g.no, g.no],
    ['Enable / disable public view', g.yes, g.no, g.no, g.no],
    ['Toggle item visibility in public view', g.yes, g.no, g.no, g.no],
    ['Database backup & restore', g.yes, g.no, g.no, g.no],
    ['Change own password', g.yes, g.yes, g.no, g.yes],
    ['Turn own emails off and on', g.yes, g.yes, g.yes, g.yes],
])}`,
    },
    'public-view': {
        title: 'Public View',
        body: (g) => html`
<p>Public View exposes a read-only, login-free page at <code>/public</code> that shows whichever inventory items you choose. Embed it in any website or intranet portal with a single <code>&lt;iframe&gt;</code> tag.</p>

${g.part(null, 'Enabling public view')}
${g.steps([
    html`Go to ${g.path('Settings', 'Public View')} (Admin only).`,
    html`Check ${g.w('Enable public view')} and click ${g.w('Save')}.`,
    'An embed code and direct link appear immediately.',
])}

${g.part(null, 'Selecting visible items')}
<p>With public view enabled, a table lists every item in your inventory. Toggle the switch on any row to make that item visible on the public page. Changes take effect instantly - no save button needed.</p>
${g.note(html`Items with no toggle enabled are not shown even if public view is on. Disabling public view hides <em>all</em> items regardless of individual toggles.`)}

${g.part(null, 'The embed code')}
<p>Copy the <code>&lt;iframe&gt;</code> snippet from the ${g.w('Embed Code')} card and paste it into any web page. The iframe shows item names, type (Reusable / Consumable), category, location, and live availability - it refreshes when the page is reloaded.</p>
<p>For access from outside, use the public address of the server instead of the local one.</p>
${g.code(`<iframe src="${HOST}/public" width="100%" height="600"
        frameborder="0" style="border:none;border-radius:8px;"></iframe>`)}

${g.part(null, 'What visitors see')}
<ul>
    <li>Items grouped by category, sorted alphabetically</li>
    <li>A colored availability pill: ${g.w('{0} available', 'X')} / ${g.w('{0} available', 'X')} (low stock) / ${g.w('{0} available', 0)}</li>
    <li>Item location (if set)</li>
    <li>A small type indicator dot (petrol = Reusable, green = Consumable)</li>
</ul>
<p>Visitors cannot log in, check out items, or modify anything from the public page.</p>

${g.part(null, 'Permissions')}
${g.table(['Action', 'Admin', 'Manager', 'Viewer'], [
    ['Enable / disable public view', g.yes, g.no, g.no],
    ['Toggle individual item visibility', g.yes, g.yes, g.no],
])}
<p>The page ${g.path('Settings', 'Public View')} with the switches is shown to Admins only.</p>`,
    },
};
