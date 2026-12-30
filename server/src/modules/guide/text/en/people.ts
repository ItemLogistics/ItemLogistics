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
<p>Everybody who works with the app gets an account of their own. The activity log then shows who did what. Only Admins manage the accounts, under ${g.path('Settings', 'Users')}.</p>

${g.part(null, 'Adding a user')}
${g.steps([
    html`Click ${g.w('Add User')}.`,
    'Enter a username and a password. The username has at least 3 characters, the password at least 8. The name and the email address can stay empty.',
    html`Choose the ${g.see('roles', 'role')}. It decides what the user may do.`,
    html`Click ${g.w('Create User')}.`,
    html`Tell the user the username and the password. Users can change the password themselves under ${g.w('My Account')}.`,
])}

${g.part(null, 'Changing a user')}
<p>${g.w('Edit')} (the pencil) opens the name, email address, role and password. An empty password field leaves the password as it is. The username cannot be changed.</p>
<p>If somebody has forgotten the password, set a new one here. With the module ${g.w('Email Delivery')} users can also do it themselves, see ${g.see('password-reset')}.</p>

${g.part(null, 'When somebody leaves')}
<ul>
    <li>${g.w('Suspend')} (the pause sign) locks the account. The user can no longer sign in, and ${g.w('Reactivate')} undoes it.</li>
    <li>${g.w('Delete')} (the bin) removes the account for good. The activity log keeps the name.</li>
</ul>
${g.note('A new password, another role and a suspension end every sign-in of that user at once, on all devices.')}
<p>You cannot suspend or delete your own account. So there is always an Admin who can sign in.</p>`,
    },
    roles: {
        title: 'Role Reference',
        body: (g) => html`
<p>The role of a user decides what the user sees and may do. An Admin sets it, see ${g.see('users')}.</p>
<ul>
    <li>${g.w('Viewer')}: looks things up and reads the reports, but books nothing.</li>
    <li>${g.w('Staff')}: checks out, takes back and uses up. For the daily work in the warehouse.</li>
    <li>${g.w('Manager')}: also looks after the items, clients and locations, and reads all reports.</li>
    <li>${g.w('Admin')}: may do everything, also manage users and set up the app.</li>
</ul>
${g.table(['What', 'Admin', 'Manager', 'Staff', 'Viewer'], [
    ['See items, stock and who has what', g.yes, g.yes, g.yes, g.yes],
    ['See clients and save their checkouts as a file', g.yes, g.yes, g.yes, g.yes],
    ['Check out, return and consume', g.yes, g.yes, g.yes, g.no],
    ['Hand out kits and take them back', g.yes, g.yes, g.yes, g.no],
    ['Set items aside in prepared orders and hand them over', g.yes, g.yes, g.yes, g.no],
    ['See contracts', g.yes, g.yes, g.yes, g.yes],
    ['Add, change and delete contracts', g.yes, g.yes, g.no, g.no],
    ['Assign contracts to checkouts', g.yes, g.yes, g.yes, g.no],
    ['See software and licences', g.yes, g.yes, g.yes, g.yes],
    ['Add, change, renew and delete software and licences, see licence keys', g.yes, g.yes, g.no, g.no],
    ['Put software and licences on a device, take them off, change the version', g.yes, g.yes, g.yes, g.no],
    ['Mark software and licences as checked', g.yes, g.yes, g.yes, g.no],
    ['Seal cases, check and open seals', g.yes, g.yes, g.yes, g.no],
    ['Send items out for service and take them back', g.yes, g.yes, g.no, g.no],
    ['Move items and boxes by scanning, use check places', g.yes, g.yes, g.yes, g.no],
    ['Work on the Terminal', g.yes, g.yes, g.yes, g.no],
    ['Add a client during a checkout', g.yes, g.yes, g.yes, g.no],
    ['Restock', g.yes, g.yes, g.no, g.no],
    ['Mark as lost or found, write off', g.yes, g.yes, g.no, g.no],
    ['Add, change and delete items', g.yes, g.yes, g.no, g.no],
    ['Enter and remove serial numbers and additional numbers', g.yes, g.yes, g.no, g.no],
    ['Set the condition of a piece', g.yes, g.yes, g.yes, g.no],
    ['Change and delete clients', g.yes, g.yes, g.no, g.no],
    ['Import items and clients', g.yes, g.yes, g.no, g.no],
    ['Categories, tags, conditions, locations, number templates, vendors', g.yes, g.yes, g.no, g.no],
    ['Reports, with printing and export', g.yes, g.yes, g.no, g.yes],
    ['The reports on value and forecast', g.yes, g.yes, g.no, g.no],
    ['Change their own password', g.yes, g.yes, g.yes, g.yes],
    ['Choose their own emails and accent colour', g.yes, g.yes, g.yes, g.yes],
    ['Manage users', g.yes, g.no, g.no, g.no],
    ['Switch modules, set up webhooks and API keys', g.yes, g.no, g.no, g.no],
    ['Set up the network, HTTPS and notifications', g.yes, g.no, g.no, g.no],
    ['Set up the public view and choose its items', g.yes, g.no, g.no, g.no],
    ['Back up and restore the database', g.yes, g.no, g.no, g.no],
])}
<p>The link to the ${g.see('terminal', g.w('Terminal'))} is shown to Admins, Managers and Staff. Viewers cannot open it.</p>`,
    },
    'public-view': {
        title: 'Public View',
        body: (g) => html`
<p>The public view is a page that shows chosen items to people without an account, for example on the intranet. They can only read there. Only Admins set it up.</p>

${g.part(null, 'Switching it on')}
${g.steps([
    html`Open ${g.path('Settings', 'Public View')}.`,
    html`Switch on ${g.w('Enable public view')} and click ${g.w('Save')}.`,
    html`Under ${g.w('Visible Items')}, switch on every item that the page should show. Each switch works at once.`,
    html`Open the address beside ${g.w('Direct link:')} and check the page.`,
])}
${g.warn('Everybody who can reach the server can open this page, without a password. Show only what everybody may know.')}

${g.part(null, 'What visitors see')}
<p>The page shows the name, type, location and available number of each item, sorted by category. Items that are running low are marked. The numbers are those from the moment the page was opened. Reload the page for the current ones.</p>
<p>Who has an item is not shown.</p>

${g.part(null, 'Showing it inside another website')}
${g.steps([
    html`Under ${g.w('Embed Code')}, copy the code.`,
    'Paste it into the other website, where the list should appear.',
    'If people from outside should see it, replace the address in the code by the public address of the server.',
])}
${g.code(`<iframe src="${HOST}/public" width="100%" height="600"
        frameborder="0" style="border:none;border-radius:8px;"></iframe>`)}`,
    },
};
