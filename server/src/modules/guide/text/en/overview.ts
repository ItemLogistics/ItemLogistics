// The user guide in English, chapter "Finding things" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const overview: ChapterText<'overview'> = {
    title: 'Finding things',
    dashboard: {
        title: 'Dashboard',
        body: (g) => html`
<p>The Dashboard is the first page you see after logging in. It shows what there is <strong>to do today</strong>, and beside it what can be checked out.</p>

${g.part(null, 'To do today')}
<p>Each row is one thing to do, the oldest first. A group is shown only while it has rows, and lists the first 100; the link below it shows all of them in the inventory.</p>
${g.table(['Group', 'Shows', 'Button'], [
    [g.w('Overdue'), 'What has been out for more than 7 days, with the borrower and the job', html`${g.w('Check In')} books the return right away; ${g.w('Notes')} beside it adds a note first. A kit has ${g.w('Open kit')} instead, where all of it is checked in`],
    [g.w('In check'), html`Pieces that wait at a ${g.see('check-places', 'check place')}`, g.w('OK, back to stock')],
    [g.w('Expired or expiring soon'), 'Items with their expiry date', 'None'],
    [g.w('Maintenance due'), 'Items whose maintenance is due, except those that are away for it already', html`${g.w('Send Out')} opens the maintenance of the item (Admin and Manager)`],
    [g.w('Low Stock'), 'Items at or below their minimum quantity', html`${g.w('Refill')} opens the item, for consumables (Admin and Manager)`],
])}
<p>Click the name in a row to open the item over the page. With the keyboard, the arrow keys move from row to row and Enter opens the item. A Viewer sees the same rows without the buttons.</p>

${g.part(null, 'Figures')}
<p>At the top are the number of items, the pieces in stock, the items that are low, and the pieces that are checked out, with those in check below. ${g.w('Low Stock')} and ${g.w('Checked Out')} are links to these items in the inventory.</p>

${g.part(null, 'Beside the list')}
${g.table(['List', 'Shows'], [
    [g.w('Available to Checkout'), html`All reusable items with units available. Type a name, a category or a location to filter it. ${g.w('Checkout')} opens the scan window with that item`],
    [g.w('Other checkouts'), 'What is out, but not overdue'],
    [g.w('Lost Items'), 'What has been marked lost, with the last person who had it and the date'],
    [g.w('Recent Activity'), 'The 10 most recent actions of all users: checkouts, check-ins, edits, imports, and more'],
])}
<p>The links ${g.w('View report')} and ${g.w('Full log')} lead to the detailed report. They are shown only while ${g.see('reports')} is on, to those who may open it.</p>

${g.part(null, 'Quick scan')}
<p>The field ${g.w('Search or scan')} at the top of every page takes a barcode, a SKU or a name; see ${g.see('barcode-scanning')}. Once an item is found you can check it out, check it in, consume, or restock it without leaving the Dashboard.</p>`,
    },
    'inventory-page': {
        title: 'Inventory Page',
        body: (g) => html`
<p>Click ${g.w('Inventory')} in the top navigation bar to see all items in a searchable, filterable table.</p>

${g.part(null, 'Searching and filtering')}
<p>Use the search box to find items by name, SKU, location, or category. Select a category from the dropdown next to the search box to narrow the list to a single category. Both filters can be active at the same time. When any filter is active, a clear button (X) appears to reset in one click.</p>

${g.part(null, 'The item table')}
<p>Each row shows the item's name, type, category, SKU, location, total quantity, available quantity, minimum quantity, expiry date, and status badge. On smaller screens some columns are hidden to fit the layout. Start typing in the search box and the list filters instantly - no need to press Enter or click a button.</p>
<p>Click any row to open the <strong>item detail screen</strong>, which shows full details and lets you check out, check in, consume, or restock the item without navigating away from the list.</p>

${g.part(null, 'Adding and importing items')}
<p>Admin and Manager users see an ${g.w('Add Item')} button and an ${g.w('Import')} button at the top right. Add Item opens a form to fill in. Import opens the CSV import screen.</p>

${g.part(null, 'Deleting items')}
<p>Admins and Managers see a trash icon at the right of each row. Click it and confirm to permanently delete the item. An item with pieces on loan or in check cannot be deleted until they are back or released, and neither can a kit that is out.</p>`,
    },
    search: {
        title: 'Full-text search',
        body: (g) => html`
<p>The module ${g.w('Full-text search')} finds items by several words in any order, by parts of words and without umlauts and accents, the best match first. It is on by default.</p>
<p>Name, SKU, location, description, category and tags are always searched.</p>
<p>What else is searched is set under ${g.path('Settings', 'Modules', 'Full-text search', 'Configure')}: product data, hazardous materials, serial numbers, current checkouts, closed checkouts and the activity log.</p>
<p>Closed checkouts and the activity log are off at first; each has a group of its own.</p>
<p>When nothing is found, the search shows items with similar words, so an item is found in spite of a typing mistake.</p>`,
    },
    'status-badges': {
        title: 'Status Badges',
        body: (g) => html`
<p>These badges appear on item rows in the Inventory list. Each item shows one status: Low Stock, Lost, Out, In check or OK, the first that applies. The Stock Levels report shows only Low Stock and OK, as it has columns for the rest.</p>
${g.table(['Badge', 'Meaning'], [
    [g.w('OK'), 'Available quantity is above the minimum threshold'],
    [g.w('Low Stock'), 'Available quantity is at or below the minimum quantity'],
    [g.w('Out'), 'One or more units are currently checked out (Reusable)'],
    [g.w('In check'), html`One or more units wait at a ${g.see('check-places', 'check place')}`],
    [g.w('Lost'), 'One or more units have been marked lost'],
    [g.w('Expired'), 'Expiry date has passed'],
    [html`<strong>Exp MMM D</strong>`, 'Expiry date is within the next 30 days'],
    [g.w('Reusable'), 'Item type indicator'],
    [g.w('Consumable'), 'Item type indicator'],
])}`,
    },
};
