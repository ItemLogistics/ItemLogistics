// The user guide in English, chapter "Items" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const items: ChapterText<'items'> = {
    title: 'Items',
    'item-types': {
        title: 'Item Types',
        body: (g) => html`
<p>Every item has a type. It decides whether the item comes back or is used up.</p>
${g.table(['Type', 'Use it for', 'Buttons'], [
    [g.w('Reusable'), 'Things that go out and come back, such as laptops, tools and keys', html`${g.w('Check Out')}, ${g.w('Check In')}, ${g.w('Mark Lost')}`],
    [g.w('Consumable'), 'Stock that is used up, such as batteries, cable ties and cleaning supplies', html`${g.w('Consume stock')}, ${g.w('Refill')}`],
])}
<p>For a reusable item, ${g.w('Available')} is what can be handed out now. Pieces that are checked out, ${g.see('check-places', 'in check')}, lost or in ${g.see('maintenance', 'maintenance')} are not counted. A consumable has only one number, ${g.w('In Stock')}.</p>
<p>The third type is the ${g.w('Kit')}. It puts several items together, so that they are handed out in one step. It can be chosen while the module ${g.w('Kits & Bundles')} is on, see ${g.see('kits')}.</p>

${g.part('changing-type', "Changing an item's type")}
<p>Admins and Managers can turn a reusable item into a consumable and the other way round.</p>
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    html`Click the button under the type, for example ${g.w('Convert to {0}', 'Consumable')}.`,
    html`The button now asks ${g.w('Confirm convert to {0}?', 'Consumable')} Click it again within four seconds.`,
])}
<p>A reusable item can only be changed when all its pieces are back. None may be checked out, in check, lost or in maintenance. Its ${g.see('serial-numbers', 'serial numbers')} must be removed first. The type of a kit cannot be changed.</p>
${g.note('The quantity stays as it is. The change is recorded in the activity log.')}`,
    },
    'adding-items': {
        title: 'Adding Items',
        body: (g) => html`
<p>Admins and Managers add new items on the page ${g.w('Inventory')}.</p>
${g.steps([
    html`Click ${g.w('Add Item')} or press <kbd>F8</kbd>.`,
    html`Enter the ${g.w('Name')} and choose the ${g.w('Item Type')}. ${g.w('Consumable')} is chosen at first.`,
    html`Scan or type the ${g.w('SKU / Barcode')} if the item has one.`,
    html`Enter how many there are under ${g.w('In Stock')}. For a reusable item the field is called ${g.w('Total Quantity')}.`,
    html`Fill in ${g.w('Minimum Quantity')}, ${g.w('Location')} and ${g.w('Category')} if they are needed.`,
    html`Click ${g.w('More details')} for the other fields.`,
    html`Click ${g.w('Add Item')} at the bottom.`,
])}
<p>Only the name, the type and the quantity are required. The quantity is a whole number. A kit has no quantity of its own, so the field is missing there.</p>
${g.table(['Field', 'What it is for'], [
    [g.w('SKU / Barcode'), html`The code on the item. Whoever scans it finds the item. The camera button reads it with the camera, ${g.w('Lookup Product')} ${g.see('product-lookup', 'searches for the product')} on the internet.`],
    [g.w('Minimum Quantity'), html`When no more than this is left, the item is shown as ${g.w('Low Stock')}. With 0 there is no warning.`],
    [g.w('Location'), html`The usual place of the item. A new name creates the location, see ${g.see('locations')}.`],
    [g.w('Category'), html`The group of the item, see ${g.see('categories')}. The plus button creates a new one.`],
    [g.w('Expiry Date'), html`Only for consumables, see ${g.see('expiry-dates')}.`],
    [g.w('Tags'), html`Short labels, see ${g.see('tags')}.`],
    [g.w('Scan Warning'), 'A note that appears whenever the item is scanned, for example "Wear gloves".'],
    [g.w('Description'), 'Anything else worth knowing. It stands in the details of the item.'],
    [g.w('Safety Data Sheet'), html`For hazardous substances, while the module is on, see ${g.see('safety-data-sheets')}.`],
    [g.w('Location required'), html`The item cannot be saved without a location, see ${g.see('locations')}.`],
])}
<p>Some things are added after saving, with ${g.w('Edit')}: the ${g.see('serial-numbers', 'serial numbers')} of the pieces, the items of a kit, the ${g.see('cost-valuation', 'cost')} and the ${g.see('maintenance', 'maintenance schedule')}.</p>
${g.note(html`Many items at once are added faster with a ${g.see('csv', 'CSV file')}.`)}`,
    },
    'editing-items': {
        title: 'Editing Items',
        body: (g) => html`
<p>Click an item in the list to see everything about it. It opens beside the list. On a small screen it takes the place of the list, and ${g.w('Back to the list')} leads back.</p>
<p>At the top are the picture, the type, the place, the category, the SKU and the tags. The figures below show ${g.w('Total')}, ${g.w('Available')}, ${g.w('Checked Out')}, ${g.w('In check')}, ${g.w('In maintenance')}, ${g.w('Lost')} and ${g.w('Min Qty')}, as far as they apply. A consumable shows ${g.w('In Stock')} and ${g.w('Min Qty')}.</p>

${g.part(null, 'Changing an item')}
<p>Admins and Managers can change an item.</p>
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    'Change the fields. They are spread over several tabs.',
    html`Click ${g.w('Save')}.`,
])}
${g.table(['Tab', 'What is there'], [
    [g.w('General'), 'Name, quantity, minimum quantity, serial numbers, location and category. For a kit also its items'],
    [g.w('Details'), 'SKU, expiry date, tags, scan warning and description'],
    [g.w('Safety'), html`The ${g.see('safety-data-sheets', 'safety data sheet')}`],
    [g.w('Cost'), html`The ${g.see('cost-valuation', 'cost')}, with its own button ${g.w('Save Cost')}`],
    [g.w('Maintenance'), html`The ${g.see('maintenance', 'maintenance schedule')} of a reusable item, with its own button ${g.w('Save Schedule')}`],
])}
<p>The last three tabs belong to modules and are only there while the module is on.</p>
<p>The quantity of a reusable item cannot be set lower than what is checked out, in check, lost and in maintenance. If somebody books the item while it is being edited, the app shows the new quantity. Check it and save again.</p>

${g.part(null, 'Deleting an item')}
<p>Admins and Managers delete an item on the page ${g.w('Inventory')}: open it, click the trash button at the top and confirm with ${g.w('Delete')}. An item cannot be deleted while pieces are checked out or in check, nor a kit while it is checked out.</p>
${g.warn('Deleting cannot be undone. The checkout history of the item is deleted too.')}`,
    },
    'expiry-dates': {
        title: 'Expiry Dates',
        body: (g) => html`
<p>A consumable can have an expiry date, so that it is used in time.</p>

${g.part(null, 'Setting the date')}
<p>Admins and Managers enter it under ${g.w('Expiry Date')}. For a new item the field is under ${g.w('More details')}, for an existing one under ${g.w('Edit')} on the tab ${g.w('Details')}. Leave it empty if the item does not expire.</p>

${g.part(null, 'Finding what expires')}
<ul>
    <li><strong>In the list:</strong> the item is marked ${g.w('Expiring soon')} from 30 days before the date, and ${g.w('Expired')} after it. ${g.w('Expired or expiring soon')} above the list shows only these items.</li>
    <li><strong>In the item:</strong> the date itself stands on the tab ${g.w('Details')}.</li>
    <li><strong>In the report</strong> ${g.path('Reports', 'Expiry')}: one list with what is ${g.w('Expired')}, and one with ${g.w('Expiring within 90 days')}. The column ${g.w('Days Left')} is yellow from 30 days and red from 7 days.</li>
</ul>`,
    },
    'serial-numbers': {
        title: 'Serial Numbers',
        body: (g) => html`
<p>With serial numbers the app tells the pieces of a reusable item apart, for example ten radios of the same kind. It then knows where each piece is, who has it and who had it before. In lists a serial number is marked <strong>S/N</strong>.</p>
<p>An item can have pieces with and without a serial number. Admins and Managers enter and change the numbers.</p>

${g.part(null, 'Entering serial numbers')}
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    html`Click into the field ${g.w('Serial numbers')} below the quantity.`,
    html`Scan one number after the other. Or type a number and press <kbd>Enter</kbd>. Each number is saved at once.`,
])}
<p>Sometimes the app asks a question. Further scans wait until it is answered:</p>
<ul>
    <li><strong>More numbers than pieces:</strong> ${g.w('Raise the quantity')} adds a piece, ${g.w('Do not add')} leaves the number out. After raising it, the app does not ask again until the window is closed.</li>
    <li><strong>The code of the product</strong> (EAN or UPC): it is the same on every piece and seldom the serial number. ${g.w('Add anyway')} takes it all the same.</li>
</ul>
<p>If pieces are out without a number, buttons appear below the new number. Scanning can go on. Choose which piece it is, for example ${g.w('This is the one from {0}', 'Anna Berger')}, ${g.w('It was in check at {0}', 'Workbench')} or ${g.w('It was on the shelf')}.</p>
<p>A number that cannot be taken stays below the field, with the reason.</p>
<p>${g.w('Print labels')} above the numbers opens the ${g.see('labels', g.w('Barcode Sheet'))} for all pieces of the item. The button is there while the modules ${g.w('Reports')} and ${g.w('Labels')} are on. New items can also bring their numbers along in a ${g.see('csv', 'CSV file')}.</p>

${g.part(null, 'Correcting and removing a number')}
<p>The pencil beside a number corrects it. The history of the piece stays. The cross removes the number while the piece is in stock, and asks what happened to it:</p>
<ul>
    <li>${g.w('Piece is gone (quantity -1)')} lowers the quantity by one.</li>
    <li>${g.w('Only remove the number')} keeps the quantity. The piece then has no number.</li>
</ul>
<p>If the same number is entered again later, the piece is back with its history.</p>

${g.part(null, 'Working with one piece')}
<p>Scan the serial number instead of the SKU. This works in the field at the top, in the scan window, on the ${g.see('terminal', g.w('Terminal'))} and in ${g.see('scan-several')}. The card of the piece shows where it is, who has it and its ${g.w('Checkout History')}. From there it can be checked out and returned. After the serial number, scan a label and click the button to give the piece a ${g.see('location-labels', 'shelf of its own')} or to put it ${g.see('check-places', 'into check')}. Admins and Managers can also mark it as lost or found.</p>
<p>Opening the item shows all its serial numbers with their state. ${g.w('Check Out')} beside a free piece puts it into the form.</p>
<p>If every piece on the shelf has a number, the SKU is not enough to hand one out. Scan the serial number or choose it from the list.</p>
<p>If a piece was lost without a number, Admins and Managers can say later which one it was. Open the item, choose it under ${g.w('Which piece is it?')} and click ${g.w('Save')}.</p>`,
    },
};
