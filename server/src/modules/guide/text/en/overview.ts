// The user guide in English, chapter "Finding things" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const overview: ChapterText<'overview'> = {
    title: 'Finding things',
    dashboard: {
        title: 'Overview',
        body: (g) => html`
<p>The page ${g.w('Dashboard')} opens after signing in and shows what is to be done today. Everybody sees it. Viewers have no buttons for booking.</p>
${g.picture('overview', 'The overview "To do today": an item that is overdue, a piece in check and an item that is low, each with its button')}

${g.part(null, 'To do today')}
<p>Each row is one thing to do, the most urgent first. A group without rows is not shown.</p>
${g.table(['Group', 'What it shows', 'What to do'], [
    [g.w('Overdue'), 'What has been out for more than 7 days, with the name of the person', html`${g.w('Check In')} books the return at once. ${g.w('Notes')} adds a note to it first. For a kit, click ${g.w('Open kit')}`],
    [g.w('Overdue prepared orders'), html`${g.see('prepared-orders', 'Prepared orders')} whose day of the review has come`, html`${g.w('Open prepared order')} opens it to hand it over, cancel it or choose a later day`],
    [g.w('In check'), html`Pieces at a ${g.see('check-places', 'check place')}, without those that belong there because of their ${g.see('conditions', 'condition')}`, g.w('OK, back to stock')],
    [g.w('Expired or expiring soon'), 'Consumables in stock that have expired or expire within 30 days', 'Use them first, or take them off the shelf'],
    [g.w('Maintenance due'), 'Items with maintenance that is overdue or due within 14 days', html`${g.w('Send Out')} opens the maintenance of the item (Admins and Managers)`],
    [g.w('Software and licences'), html`${g.see('software')} with an end that is near or past, or a regular check whose day has come, while the module is on`, html`${g.w('Mark as checked')} reports the check as done (everybody except Viewers). ${g.w('Open')} shows the entry, to renew it for example`],
    [g.w('Low Stock'), 'Items at or below their minimum quantity', html`${g.w('Refill')} opens a consumable to add stock (Admins and Managers)`],
])}
<p>Click a name to open the item, the prepared order or the entry. After a return, the row stays and shows ${g.w('Undo')}. A return can be undone for 10 minutes.</p>
<p>A group lists at most 100 rows. The link below it opens the complete list.</p>
<p>While the module for ${g.see('prepared-orders', 'prepared orders')} is on, or one is overdue, there are buttons above the list. ${g.w('Maintenance')}, ${g.w('Checkout time overdue')} and ${g.w('Overdue prepared orders')} show only this group, and so does ${g.w('Software')} while its module is on. ${g.w('All')} shows everything again. The group ${g.w('Overdue')} is then called ${g.w('Checkout time overdue')} too. The rest of the page always counts everything.</p>

${g.part(null, 'The four figures')}
<p>At the top are all items, all pieces, the items that are low, and the pieces that are checked out. ${g.w('Total Quantity')} also counts the pieces that are out at the moment. ${g.w('Low Stock')} and ${g.w('Checked Out')} open the list of these items. Small lines below ${g.w('Checked Out')} count what is neither available nor checked out: ${g.w('In check')}, ${g.w('Set aside: {0}', '…')} for ${g.see('prepared-orders', 'prepared orders')}, and installed pieces.</p>

${g.part(null, 'Beside the list')}
${g.table(['List', 'What it shows'], [
    [g.w('Available to Checkout'), html`Reusable items that are on the shelf. Type a name, a category or a location to find one. ${g.w('Checkout')} opens the scan window with this item`],
    [g.w('Other checkouts'), 'What is out, but not overdue'],
    [g.w('Lost Items'), 'What was marked lost, with the last person who had it'],
    [g.w('Recent Activity'), 'The 10 newest entries of the activity log'],
])}
<p>${g.w('View report')} and ${g.w('Full log')} open the ${g.see('reports', 'report')} for a list. Only those who may open reports see these links.</p>

${g.part(null, 'Search from every page')}
<p>The field ${g.w('Search or scan')} at the top is on every page. How it works is described under ${g.see('barcode-scanning')}. The keys are listed under ${g.see('inventory-page')}.</p>`,
    },
    'inventory-page': {
        title: 'Inventory',
        body: (g) => html`
<p>The page ${g.w('Inventory')} lists all items, with their location and how many are available. Everybody can search and look. Everybody except Viewers can check out, check in and use up items. Admins and Managers also add, change and delete items.</p>
${g.picture('inventory', 'The list of the inventory with the state of each item, and beside it an open item with its stock bar and the form for checking out')}

${g.part(null, 'Find an item')}
<ul>
    <li><strong>Search:</strong> type into the field at the top. The list shows what fits while you type. More about it under ${g.see('search')}.</li>
    <li><strong>By state:</strong> the buttons above the list show only items in one state, for example ${g.w('Low Stock')} or ${g.w('Lost')}. The number says how many there are.</li>
    <li><strong>By type:</strong> ${g.w('Reusable')}, ${g.w('Consumable')} or ${g.w('Kit')}.</li>
    <li><strong>By category:</strong> choose one under ${g.w('All Categories')}.</li>
    <li><strong>Order:</strong> choose it under ${g.w('Sort by')}, or click a column heading. ${g.w('Reverse order')} turns it around.</li>
</ul>
<p>Search, state, type and category can be combined. To remove a state or type, click its button again. ${g.w('Clear filters')} removes everything at once.</p>
<p>Below the list, choose whether a page has 5, 10, 50 or 100 items.</p>

${g.part(null, 'Open an item')}
<p>Click a row. The item opens beside the list, on a phone in place of the list. There you ${g.see('checkout', 'check it out and in')} or ${g.see('consumables', 'use it up')}.</p>
<ul>
    <li>${g.w('Show wide')} gives the item more room, ${g.w('Show beside the list')} brings the list back.</li>
    <li>${g.w('Back to the list')} leads back from a wide item and on a phone.</li>
    <li>If you typed something and did not book it, the app asks before it opens another item. ${g.w('Keep editing')} keeps it, ${g.w('Discard')} drops it.</li>
</ul>

${g.part(null, 'Add, change and delete')}
<p>These buttons are only for Admins and Managers.</p>
<ul>
    <li>${g.w('Add Item')} at the top right opens the form for a ${g.see('adding-items', 'new item')}.</li>
    <li>${g.w('Import')} beside it reads many items from a ${g.see('csv', 'CSV file')}.</li>
    <li>${g.w('Edit')} and ${g.w('Delete')} are at the top of the opened item.</li>
</ul>
${g.warn('A deleted item is gone for good. Items with pieces that are out, in check or installed in a machine cannot be deleted, and neither can a kit that is out.')}

${g.part(null, 'With the keyboard')}
<p>The keys work on the overview and in the inventory. The bar at the bottom shows which ones work at the moment. You can also click them there.</p>
${g.table(['Key', 'What it does'], [
    [html`<kbd>↑</kbd> <kbd>↓</kbd>`, 'Go to the next or previous item'],
    [html`<kbd>Enter</kbd>`, 'Open the item, then show it wide. In a form it books'],
    [html`<kbd>F2</kbd>`, 'Go to the form for checking out or using up'],
    [html`<kbd>F4</kbd>`, 'Go to the return, or for a consumable to adding stock (Admins and Managers)'],
    [html`<kbd>F8</kbd>`, 'Add an item (Admins and Managers). What is typed in the field at the top is taken over'],
    [html`<kbd>Esc</kbd>`, 'Go back to the list'],
])}
<p>F2 and F4 book nothing. They only put the cursor in the right place.</p>`,
    },
    search: {
        title: 'Full-text search',
        body: (g) => html`
<p>The full-text search finds an item even if you know only parts of its name. It is on by default. An admin can turn it off.</p>

${g.part(null, 'How to search')}
<ul>
    <li><strong>Several words in any order:</strong> <em>tester cable</em> finds “Cable Tester”.</li>
    <li><strong>Parts of words:</strong> <em>screw</em> finds “Cordless Screwdriver”.</li>
    <li><strong>Without umlauts and accents:</strong> <em>cafe</em> finds “Café”.</li>
    <li><strong>With a typing mistake:</strong> if nothing fits, items with similar words are shown.</li>
</ul>
<p>The best match comes first.</p>

${g.part(null, 'What is searched')}
<p>Name, SKU, location, description, category and tags are always searched. An admin sets the rest under ${g.path('Settings', 'Modules', 'Full-text search', 'Configure')}:</p>
${g.table(['Switch', 'What it searches', 'At first'], [
    [g.w('Product data'), html`Manufacturer, name and description from the ${g.see('product-lookup', 'product lookup')}`, 'on'],
    [g.w('Hazardous materials'), html`Chemical name and CAS number of the ${g.see('safety-data-sheets', 'safety data')}`, 'on'],
    [g.w('Serial numbers'), html`The ${g.see('serial-numbers', 'numbers of single pieces')}`, 'on'],
    [g.w('Current checkouts'), 'Who has the item now, job number and note', 'on'],
    [g.w('Closed checkouts'), 'The same for what was returned or written off', 'off'],
    [g.w('Activity log'), 'Entries of the activity log, for those who may open reports', 'off'],
    [g.w('Similar words when nothing is found'), 'Items with similar words, in case of a typing mistake', 'on'],
])}
<p>The switches ${g.w('Product data')} and ${g.w('Hazardous materials')} are there only while their module is on.</p>
<p>Hits from closed checkouts and from the activity log are in groups of their own, below the items.</p>

${g.part(null, 'Where it works')}
<p>It works in the field at the top of every page, in the inventory, in the scan window under ${g.w('Name')} and on the ${g.see('terminal', g.w('Terminal'))}. A scanned code is always compared as a whole. If the module is off, the item must contain the text as you type it, in the same order and with umlauts.</p>`,
    },
    'status-badges': {
        title: 'States',
        body: (g) => html`
<p>In the inventory, an icon with a word shows what needs attention. An item without a state needs nothing.</p>
${g.table(['State', 'Meaning'], [
    [g.w('Expired'), 'The expiry date has passed'],
    [g.w('Low Stock'), 'The available quantity is at or below the minimum'],
    [g.w('Incomplete'), 'Parts are missing, so no complete kit is available'],
    [g.w('Lost'), 'At least one piece was marked lost'],
    [g.w('Expiring soon'), 'The item expires within 30 days'],
    [g.w('In check'), html`At least one piece is at a ${g.see('check-places', 'check place')}`],
    [g.w('Prepared'), html`At least one piece is set aside in a ${g.see('prepared-orders', 'prepared order')}`],
    [g.w('Out for maintenance'), html`At least one piece is away for ${g.see('maintenance', 'maintenance')}`],
    [g.w('Checked Out'), 'At least one piece is out'],
])}
<p>The table starts with the most urgent state. A row shows at most two states. For more, it shows a number such as <strong>+1</strong>. Point at it with the mouse to read all of them.</p>
<p>To see the most urgent items first, choose ${g.w('Status')} under ${g.w('Sort by')}.</p>`,
    },
};
