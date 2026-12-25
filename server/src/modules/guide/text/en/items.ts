// The user guide in English, chapter "Items" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const items: ChapterText<'items'> = {
    title: 'Items',
    'item-types': {
        title: 'Item Types',
        body: (g) => html`
<p>Every item is one of two types, chosen when you create it. You can change the type later if you need to (see ${g.see('changing-type')} below).</p>
${g.table(['Type', 'Use for', 'Operations'], [
    [g.w('Reusable'), 'Equipment that leaves and comes back: cameras, laptops, tools, keys', 'Check Out, Check In, Mark Lost'],
    [g.w('Consumable'), 'Stock that is used up: batteries, paper, cleaning supplies', 'Consume, Restock'],
])}
<p><strong>Available Quantity</strong> for Reusable items reflects how many units are physically on hand (not checked out, ${g.see('check-places', 'in check')}, lost or out for maintenance). For Consumables it is the same as the total quantity.</p>
<p>There is also a third type, the ${g.w('Kit')}, which bundles several other items together so you can hand them out or use them up in one step. Kits are an optional feature you switch on under ${g.path('Settings', 'Modules', 'Kits & Bundles')}. When the module is on, Kit becomes a choice when you add an item. See ${g.see('kits')} for the full walkthrough.</p>

${g.part('changing-type', "Changing an item's type")}
<p>If you set the wrong type, or an item's use changes, you can switch it between Reusable and Consumable. Open the item, click ${g.w('Edit')}, and use the ${g.w('Convert to {0}', '…')} link shown under the type badge (Admin or Manager only). To prevent mistakes you click it once to arm it, then click ${g.w('Confirm')} to apply.</p>
<p>Before converting a Reusable item you must <strong>check in every unit and clear any lost ones</strong> - the convert link explains what is still out and stays disabled until then, also while pieces are at a check place. ${g.see('serial-numbers', g.w('Serial numbers'))} must be removed first. Pieces out for maintenance must be back too, but the app says so only after you click ${g.w('Confirm')}. Converting a Consumable to Reusable has no such requirement.</p>
${g.note('The change is recorded in the activity log. Quantities are kept; only the way the item is tracked changes.')}`,
    },
    'adding-items': {
        title: 'Adding Items',
        body: (g) => html`
<p>Click ${g.w('Inventory')} in the top navigation bar, then ${g.w('Add Item')}. Requires Admin or Manager role - the button is not shown to Viewers.</p>
${g.table(['Field', 'Required', 'Notes'], [
    ['Name', 'Yes', 'Displayed everywhere; used in search'],
    ['Item Type', 'Yes', html`Reusable or Consumable, or Kit with the ${g.see('kits')} module. Can be ${g.see('changing-type', 'changed later')}, except for a kit`],
    ['Quantity', 'Yes', 'Total units you own, a whole number'],
    ['Minimum Quantity', 'No', 'Triggers Low Stock warning on dashboard when available stock reaches this level'],
    ['SKU / Barcode', 'No', 'Scan with camera or type; used for barcode labels and scan-to-checkout'],
    ['Location', 'No', html`Shelf, bin, room - appears in reports and search results. Can be ${g.see('locations', 'made required')}`],
    ['Category', 'No', 'Color-coded group (create categories first in Settings)'],
    ['Expiry Date', 'No', 'Consumables only. Shows the badges for expired and soon expiring items; drives the Expiry report'],
    ['Tags', 'No', html`Short labels, see ${g.see('tags')}`],
    ['Scan Warning', 'No', 'Message shown in a yellow alert whenever this item is scanned'],
    ['Description', 'No', 'Free-text notes visible in the item detail panel'],
])}`,
    },
    'editing-items': {
        title: 'Editing Items',
        body: (g) => html`
<p>Click any item row to open its detail screen, then click the ${g.w('Edit')} button (pencil icon). The detail screen closes and the edit form opens in its place - you never leave the inventory list. Every field can be changed, and the item's type can be converted from the link under the type badge (see ${g.see('changing-type')}). Requires Admin or Manager role.</p>
<p>The form has the tabs ${g.w('General')} (name, quantity, minimum, location, category, the items of a kit) and ${g.w('Details')} (SKU, expiry, tags, scan warning, description). The modules add ${g.w('Safety')}, ${g.w('Cost')} and ${g.w('Maintenance')} while they are on. The labels adapt to the item type - Consumables show ${g.w('In Stock')}, while Reusables show ${g.w('Total Quantity')} with a reminder of how many units are currently checked out so you don't set the total below what is out. Expiry Date only appears for Consumables. The quantity must be a whole number: if the field is empty or holds something else, nothing is saved and the stock stays as it is.</p>
<p>Click the <strong>magnifying glass</strong> button inside the SKU field to look up the product by its barcode (see ${g.see('product-lookup')}). Choosing a match fills in the name and links the product's image, brand, category, size, and weight to the item when you save. After saving, the detail screen reopens automatically with the updated information.</p>

${g.part(null, 'Deleting items')}
<p>Click the trash icon on the item row and confirm. Deletion is permanent. An item with pieces on loan or in check cannot be deleted. Requires Admin or Manager role.</p>`,
    },
    'expiry-dates': {
        title: 'Expiry Dates',
        body: (g) => html`
<p>Consumables can have an optional expiry date. When set, the item shows a badge in the inventory list:</p>
<ul>
    <li>${g.w('Expired')} - expiry date has passed</li>
    <li><strong>Exp MMM D</strong> - expiring within the next 30 days</li>
    <li>Plain date text - expiry is more than 30 days away</li>
</ul>

${g.part(null, 'Expiry report')}
<p>Go to ${g.path('Reports', 'Expiry')} to see a full breakdown:</p>
<ul>
    <li>${g.w('Expired')} - all items past their expiry date, sorted oldest first</li>
    <li>${g.w('Expiring within 90 days')} - sorted by date; items within 30 days are highlighted yellow, within 7 days shown in red</li>
</ul>

${g.part(null, 'Setting expiry dates')}
<p>Add or update the expiry date on the ${g.w('Add Item')} or ${g.w('Edit Item')} form using the date picker. The field appears for consumables and accepts any date; leave it blank for items that do not expire.</p>`,
    },
    'serial-numbers': {
        title: 'Serial Numbers',
        body: (g) => html`
<p>Each piece of a reusable item can have its own serial number, for example ten radios of the same kind. The app then knows which piece somebody has, where it is and who had it before. An item without serial numbers works as before, and an item can have pieces with and without one. In the lists a serial number is shown as <strong>S/N</strong>.</p>

${g.part(null, 'Entering them')}
${g.steps([
    html`Open the item and click ${g.w('Edit')}`,
    html`Click into the field ${g.w('Serial numbers')} below the quantity`,
    html`Scan the numbers one after the other, or type each one and press <strong>Enter</strong>. Each number is saved at once, so there is no need to press ${g.w('Save')} for it`,
])}
<p>If there are more numbers than pieces, the app asks once whether to raise the quantity; the answer counts for every further number until the window is closed. If a higher quantity is typed already, it does not ask. The code of the product (EAN or UPC) is the same on every piece, so the app asks before it takes one as a serial number. While a question is open, further scans wait, and none of them answers it. A number that was refused stays listed below the field with the reason.</p>
<p>If pieces of the item were lent before they had a number, the app shows below the new number who may have it. Choose ${g.w('This is the one from {0}', '…')}, or ${g.w('It was on the shelf')}.</p>

${g.part(null, 'Changing and removing them')}
<p>The pencil beside a number corrects it; its history stays. The cross removes it, only while the piece is in stock, and asks what became of the piece:</p>
<ul>
    <li>${g.w('Piece is gone (quantity -1)')} also lowers the quantity by one</li>
    <li>${g.w('Only remove the number')} keeps the quantity, and the piece is one without a number again</li>
</ul>
<p>${g.w('Print labels')} above the list opens the ${g.see('labels', g.w('Barcode Sheet'))} in a new tab with the labels of all pieces of the item selected (shown while the modules Reports and Labels are on).</p>
<p>New items can also bring their serial numbers along in a ${g.see('csv', 'CSV file')}.</p>
<p>If the same number is entered again later, the piece is back with its checkout history. An item with serial numbers cannot be ${g.see('changing-type', 'converted to a consumable')}. Requires Admin or Manager role.</p>

${g.part(null, 'Lending, returning and moving one piece')}
<p>Scan the serial number instead of the SKU, anywhere the app takes a scan: in the search at the top, in the scan window, on the ${g.see('terminal', g.w('Terminal'))} and in ${g.see('scan-several')}. The card shows where the piece is, who has it and its checkout history. A single piece can be lent, returned, moved to a shelf of its own, put into ${g.see('check-places', 'check')}, and marked as lost or found. If every piece on the shelf has a number, the SKU is not enough to lend one: the app asks for the serial number.</p>
<p>The detail screen of the item lists all serial numbers with their state. A free piece can be handed out from there with ${g.w('Check Out')}. If a piece was lost without a number, Admins and Managers can say there which one it was.</p>`,
    },
};
