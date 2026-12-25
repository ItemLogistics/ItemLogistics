// The user guide in English, chapter "Kits and maintenance" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const kits: ChapterText<'kits'> = {
    title: 'Kits and maintenance',
    kits: {
        title: 'Kits',
        body: (g) => html`
<p>A kit is a set of items that are handed out together, for example a laptop with charger and mouse. A kit has no stock of its own: only the items in it count. Admins, Managers and Staff check kits out and in. Admins and Managers create kits.</p>
<p>An Admin switches the module on under ${g.path('Settings', 'Modules', 'Kits & Bundles')}.</p>

${g.part(null, 'Creating a kit')}
${g.steps([
    html`Click ${g.w('Add Item')} on the ${g.w('Inventory')} page.`,
    html`Choose the type ${g.w('Kit')}, enter a name and save.`,
    html`Open the kit and click ${g.w('Edit')}.`,
    html`Search for the items under ${g.w('Kit Items')} and add them.`,
    'For each item, set how many pieces belong to one kit.',
])}
<p>Changes to the items of the kit are saved at once. A kit can hold reusable items and consumables, but no other kit.</p>

${g.part(null, 'Checking out a kit')}
${g.steps([
    html`Scan the kit, or click it in a list. ${g.w('Kits Available')} shows how many complete kits are possible now.`,
    html`Choose the client under ${g.w('Borrower')} and set the number of kits.`,
    html`Click ${g.w('Check Out')}.`,
])}
<p>The reusable items are then checked out to the client. The consumables count as used at once.</p>
<p>The scan window with the camera only shows how many kits are available. To check one out, open the kit from a list or use the ${g.see('terminal', g.w('Terminal'))}.</p>
<p>If there is not enough of an item, the app names it. Usually nothing can be checked out then. An Admin or Manager can allow incomplete kits when editing the kit: ${g.w('Allow checking out / using a partial kit when some items are short')}. Then ${g.w('Proceed with available')} hands out what is there.</p>

${g.part(null, 'Returning a kit')}
${g.steps([
    'Open the kit.',
    html`Find the client under ${g.w('Checked-out Kits')} and click ${g.w('Check In')}.`,
])}
<p>All parts that are still out come back together. Parts can also come back one by one, for example with ${g.see('scan-several')}. Check in the kit itself after the last part.</p>
<p>If a whole kit is lost, an Admin or Manager clicks ${g.w('Mark Lost')} beside it. This affects only the reusable parts that are still out.</p>

${g.part(null, 'Counting what was used')}
<p>Often a part of the consumables comes back unused. The app can ask for it when a kit is returned, and put the rest back into stock. An Admin switches this on:</p>
${g.steps([
    html`Go to ${g.path('Settings', 'Modules')} and click ${g.w('Configure')} (the gear) beside ${g.w('Kits & Bundles')}.`,
    html`Switch on ${g.w('Reconcile consumables at check-in')}.`,
    'Choose whether the used or the unused pieces are counted, and save.',
])}
<p>From then on, a window asks for the numbers whenever a kit with consumables is returned. ${g.w('Confirm & check in')} finishes it. If there is no time for counting, click ${g.w('Skip for now')}. The kit then waits under ${g.path('Reports', 'Reconciliation')}, where an Admin or Manager enters later what came back unused. Until then everything counts as used.</p>
${g.note(html`${g.w('Skip for now')} is only there while the module ${g.w('Reports')} is on.`)}

${g.part(null, 'Finding incomplete kits')}
<p>${g.path('Reports', 'Incomplete Kits')} shows every kit that cannot be put together now, and what is missing.</p>

${g.part(null, 'If the module is switched off')}
<p>All kits are kept. A kit that is out can still be checked in; its consumables are then not counted. Everything else is possible again when the module is back on.</p>`,
    },
    maintenance: {
        title: 'Maintenance',
        body: (g) => html`
<p>The app reminds of the next service of a reusable item, and shows what is away for service. Admins and Managers plan the service and send items out. An Admin switches the module on under ${g.path('Settings', 'Modules', 'Maintenance')}.</p>

${g.part(null, 'Planning the service')}
${g.steps([
    html`Open the item, click ${g.w('Edit')} and choose ${g.w('Maintenance')}.`,
    html`Enter the date under ${g.w('Last Maintained')}.`,
    html`Enter under ${g.w('Service Every')} how often it is due, for example every 12 months.`,
    html`Click ${g.w('Save Schedule')}.`,
])}
<p>The app works out the next date from this. Without a date or with the number 0 there is no reminder.</p>

${g.part(null, 'Seeing what is due')}
<p>The app warns from 14 days before the date, whenever the item is scanned or opened. The ${g.see('dashboard', g.w('Dashboard'))} lists these items under ${g.w('Maintenance due')}. ${g.path('Reports', 'Maintenance Due')} shows all items with a schedule, and what is away.</p>

${g.part(null, 'Sending an item out')}
${g.steps([
    html`Open the item and choose ${g.w('Maintenance')}.`,
    html`Choose the ${g.w('Vendor')} if needed, and set ${g.w('Qty')}.`,
    html`Click ${g.w('Send Out')}.`,
])}
<p>These pieces are not available until they are back. More pieces of the same item can only be sent out after that.</p>

${g.part(null, 'Taking an item back')}
${g.steps([
    html`Open the item and choose ${g.w('Maintenance')}.`,
    html`Click ${g.w('Return from maintenance')}.`,
])}
<p>The pieces are available again. The day counts as the last service, so the next date moves on by itself.</p>

${g.part(null, 'Service companies')}
<p>${g.path('Settings', 'Vendors')} holds the companies with phone, email and address. ${g.w('Add Vendor')} adds one. For a new company while sending an item out, type its name into ${g.w('Vendor')} and choose ${g.w('Create "{0}"', '…')} below the field. If a name is only typed, the app asks first: choose it, create it, or leave the field empty.</p>`,
    },
};
