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
<p>For a reusable item, ${g.w('Available')} is what can be handed out now. Pieces that are checked out, ${g.see('check-places', 'in check')}, lost, in ${g.see('maintenance', 'maintenance')} or ${g.see('installed-parts', 'installed in a machine')} are not counted. A consumable has only one number, ${g.w('In Stock')}.</p>
<p>The third type is the ${g.w('Kit')}. It puts several items together, so that they are handed out in one step. It can be chosen while the module ${g.w('Kits & Bundles')} is on, see ${g.see('kits')}.</p>

${g.part('changing-type', "Changing an item's type")}
<p>Admins and Managers can turn a reusable item into a consumable and the other way round.</p>
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    html`Click the button under the type, for example ${g.w('Convert to {0}', 'Consumable')}.`,
    html`The button now asks ${g.w('Confirm convert to {0}?', 'Consumable')} Click it again within four seconds.`,
])}
<p>A reusable item can only be changed when all its pieces are back. None may be checked out, in check, lost, in maintenance or installed in a machine. Its ${g.see('serial-numbers', 'serial numbers')} must be removed first. The type of a kit cannot be changed.</p>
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
<p>At the top are the picture, the type, the place, the category, the SKU and the tags. The figures below show ${g.w('Total')}, ${g.w('Available')}, ${g.w('Checked Out')}, ${g.w('In check')}, ${g.w('Installed')}, ${g.w('In maintenance')}, ${g.w('Lost')} and ${g.w('Min Qty')}, as far as they apply. A consumable shows ${g.w('In Stock')} and ${g.w('Min Qty')}.</p>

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
<p>The quantity of a reusable item cannot be set lower than what is checked out, in check, lost, in maintenance and installed in a machine. If somebody books the item while it is being edited, the app shows the new quantity. Check it and save again.</p>

${g.part(null, 'Deleting an item')}
<p>Admins and Managers delete an item on the page ${g.w('Inventory')}: open it, click the trash button at the top and confirm with ${g.w('Delete')}. An item cannot be deleted while pieces are checked out, in check or installed in a machine, nor a kit while it is checked out.</p>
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
    <li>${g.w('Piece is gone (quantity -1)')} lowers the quantity by one. This corrects a mistake, for example a piece that never was there. A real piece that leaves is ${g.see('broken-pieces', 'written off')}.</li>
    <li>${g.w('Only remove the number')} keeps the quantity. The piece then has no number.</li>
</ul>
<p>If the same number is entered again later, the piece is back with its history.</p>

${g.part(null, 'Working with one piece')}
<p>Scan the serial number instead of the SKU. This works in the field at the top, in the scan window, on the ${g.see('terminal', g.w('Terminal'))} and in ${g.see('scan-several')}. The card of the piece shows where it is, who has it and its ${g.w('Checkout History')}. From there it can be checked out and returned. After the serial number, scan a label and click the button to give the piece a ${g.see('location-labels', 'shelf of its own')} or to put it ${g.see('check-places', 'into check')}. Admins and Managers can also mark it as lost or found.</p>
<p>Opening the item shows all its serial numbers with their state. ${g.w('Check Out')} beside a free piece puts it into the form.</p>
<p>If every piece on the shelf has a number, the SKU is not enough to hand one out. Scan the serial number or choose it from the list.</p>
<p>If a piece was lost without a number, Admins and Managers can say later which one it was. Open the item, choose it under ${g.w('Which piece is it?')} and click ${g.w('Save')}. If this is not done, the app asks when the piece is written off.</p>`,
    },
    conditions: {
        title: 'Conditions',
        body: (g) => html`
<p>A condition says about a single piece what its status does not, for example "Broken" or "Test device". The app sets the status by itself: ${g.w('Checked Out')}, ${g.w('In check')} and so on. A condition is a status of your own. You choose the words, and it only changes when somebody changes it.</p>
<p>A condition is a hint. It does not stop anybody from checking the piece out. Where the piece is decides that: a piece that nobody should take belongs at a ${g.see('check-places', 'check place')}.</p>
<p>Only pieces with a ${g.see('serial-numbers', 'serial number')} can have a condition, one each. For pieces without a number, use a check place.</p>

${g.part(null, 'Making the list')}
<p>At first there are no conditions, and the app shows nothing of them. Admins and Managers keep the list:</p>
${g.steps([
    html`Open ${g.path('Settings', 'Conditions')}.`,
    html`Click ${g.w('Add Condition')} and enter a name.`,
    html`Choose a color if wanted, for example red for "Broken". With ${g.w('Automatic, from the name')} the app gives the condition its color.`,
    html`If the pieces with this condition have a place of their own, choose it under ${g.w('Standard location')}. It can stay empty.`,
])}
<p>In the row of a condition, the pencil changes the name, also at every piece that has it, the color and the standard location. The bin deletes it. The app says before how many pieces have it, also removed and written-off ones. They have no condition then, and nothing else about them changes.</p>

${g.part(null, 'Setting the condition of a piece')}
<p>Admins, Managers and Staff do this in the scan window, on the ${g.see('terminal', g.w('Terminal'))} or in the opened item:</p>
${g.steps([
    'Scan the serial number, or find the piece in the list of the opened item.',
    html`Click ${g.w('Set condition')} or ${g.w('Change condition')}. In the list it is the button with the plaster.`,
    html`Choose the condition. ${g.w('No condition')} takes it away.`,
])}
<p>It does not matter where the piece is: it can be on the shelf, checked out, in check, installed or lost. It keeps its condition when it is handed out, comes back, moves or is released from check. The activity log shows the old and the new condition.</p>

${g.part(null, 'Putting the piece at its standard location')}
<p>If the condition has a standard location and the piece is not there yet, its card in the scan window and on the Terminal has the button ${g.w('Put at {0}', 'Repair shelf')}. In the opened item it appears after a condition was chosen. The second line of the button says what happens:</p>
<ul>
    <li><strong>A ${g.see('check-places', 'check place')}</strong> takes the piece into check. If somebody has it, the loan ends.</li>
    <li><strong>Any other location</strong> becomes the usual place of this piece. If somebody has it, it comes back.</li>
</ul>
<p>It is only an offer: scan another label to put the piece somewhere else. After a scan of the label of a shelf, ${g.w('Move to {0}', 'Repair shelf')} only changes the usual place. A piece that is checked out stays checked out then. If the app is not certain where the piece was, it asks first. There is no button for a piece that is installed or lost.</p>
<p>A piece in check at the standard location of its condition is where it belongs. The overview does not list it under ${g.w('In check')} then. A line there says how many there are.</p>
<p>A new name of the location changes nothing. If it is merged with another one, the condition takes that one. If it is deleted, the condition has no standard location.</p>

${g.part(null, 'Finding the pieces')}
<p>Everybody who sees a serial number sees the condition beside it: on the card of the piece, in the opened item, at a location and in ${g.see('scan-several')}. The search does not find a piece by its condition. These lists do:</p>
<ul>
    <li><strong>In the inventory</strong>, ${g.w('With a condition')} above the list shows the items that have such a piece.</li>
    <li><strong>In the report</strong> ${g.path('Reports', 'Serial numbers')}, choose under ${g.w('Condition')} which pieces the list shows, and click ${g.w('Apply')}. ${g.w('Print')} and ${g.w('Export CSV')} give the same pieces.</li>
</ul>`,
    },
    'broken-pieces': {
        title: 'Broken Pieces and Test Devices',
        body: (g) => html`
<p>A broken piece can still be useful, for example for tests or for training. Two things keep it apart from the others: its ${g.see('conditions', 'condition')} says what is wrong, and its place decides that nobody takes it. When it is of no use any more, it is written off.</p>

${g.part(null, 'Keeping a broken piece')}
${g.steps([
    html`Once: under ${g.path('Settings', 'Conditions')}, add a condition such as "Broken". As its ${g.w('Standard location')} choose a ${g.see('check-places', 'check place')}, for example the repair shelf.`,
    html`Scan the serial number of the piece and click ${g.w('Set condition')}.`,
    html`Click ${g.w('Put at {0}', 'Repair shelf')} and put the piece there. It is in check then, and nobody can check it out.`,
])}
<p>If it is repaired, take the condition away and click ${g.w('OK, back to stock')}.</p>
<p>A test device that people may borrow needs only the condition. Leave it on a normal shelf, or give the condition a standard location that is no check place.</p>
<p>A piece without a serial number cannot have a condition. Put it at a check place that is only for broken pieces.</p>

${g.part(null, 'Writing off without marking it lost')}
<p>Admins and Managers write off what is of no use any more. This works for a piece with a serial number that is on the shelf, and for everything in check:</p>
${g.steps([
    html`Scan the piece, or open the item. ${g.w('Write off')} is on the card and beside each entry in check. In the list of the serial numbers it is the button with the minus sign.`,
    html`Click ${g.w('Write off')}. The app shows what the quantity will be.`,
    html`If you like, write the reason into ${g.w('Notes')}. If several pieces without a number are in check, enter how many of them go.`,
    html`Click ${g.w('Write off')} again.`,
])}
<p>If somebody has the piece, it has to come back first. If it is installed, take it out first. If other parts are installed in it, take those out first. If a piece without a number is written off while the item has free pieces with a number, the app may ask which piece it is.</p>
${g.warn('Writing off cannot be undone.')}
<p>${g.path('Reports', 'Lost Items')} shows the piece under ${g.w('Written off')}, with the place where it was, the note and who did it. Nobody is named as the one who had it last. ${g.path('Reports', 'Checked Out')} does not list it, because it was not checked out.</p>

${g.part(null, 'Which button is for what')}
${g.table(['What happened', 'What to do'], [
    ['It is broken and stays here', 'Give it a condition and put it at a check place'],
    ['It is broken and gets thrown away', html`${g.w('Write off')}`],
    ['It cannot be found', html`${g.w('Mark Lost')}. If it does not turn up, ${g.w('Write off')} under ${g.w('Lost Items')}`],
    ['It never was there, the number was a mistake', html`${g.w('Piece is gone (quantity -1)')} in the edit window. It is not listed under ${g.w('Written off')}, only in the ${g.w('Activity Log')}`],
])}`,
    },
    'additional-number': {
        title: 'Additional Number',
        body: (g) => html`
<p>Each piece with a ${g.see('serial-numbers', 'serial number')} can have one more number, for example the inventory number of the bookkeeping. Everybody who sees the serial number sees it too.</p>

${g.part(null, 'Switching it on')}
<p>An Admin switches the module on under ${g.path('Settings', 'Modules', 'Additional Number')} and can enter there what the number is called. The app shows this name in every language. If the field ${g.w('Name of the number')} is empty, the number is called ${g.w('Inventory number')}.</p>

${g.part(null, 'Entering, changing and clearing the number')}
<p>Admins and Managers do this at the piece:</p>
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    'Click the button with the tag beside the serial number.',
    html`Scan or type the number and press <kbd>Enter</kbd>. An empty field clears the number.`,
])}
<p>A number can be there only once in the whole inventory. If another piece already has it, the app names that piece. A piece that has left the stock keeps its number. If only the serial number was removed from a piece, its additional number can be given to another piece.</p>
<p>The activity log shows the old and the new number.</p>

${g.part(null, 'Finding a piece')}
<p>A scan of the number finds the piece, just as its serial number does. If the same code is also a SKU or a serial number, the app shows everything that was found, and you choose. The search finds the item by the number too. In the ${g.see('search', 'full-text search')} it belongs to ${g.w('Serial numbers')}.</p>

${g.part(null, 'Lists for the bookkeeping')}
<p>Admins, Managers and Viewers can compare the stock with the list of the bookkeeping:</p>
${g.steps([
    html`Open ${g.path('Reports', 'Serial numbers')}. The list has a row for each piece, with its additional number.`,
    html`To see only the pieces that have such a number, tick the box beside ${g.w('Search')} and click ${g.w('Apply')}.`,
    html`Click ${g.w('Print')}, or save the list as a file with ${g.w('Export CSV')}. The file has the same pieces as the list.`,
])}
<p>What was lost is under ${g.path('Reports', 'Lost Items')}. ${g.w('Written off')} shows what was written off in a period, with the additional number of each piece. The ${g.see('reports', 'saved file')} has the number too.</p>
<p>Some pieces are in none of these lists: a piece whose serial number was ${g.see('serial-numbers', 'removed')}, also with ${g.w('Piece is gone (quantity -1)')}, and the pieces of a deleted item. ${g.path('Reports', 'Activity Log')} shows when that was and who did it.</p>
${g.note('Switching the module off hides the numbers, and no scan finds them any more. They stay stored and are back when the module is switched on again.')}`,
    },
    'installed-parts': {
        title: 'Parts in a Machine',
        body: (g) => html`
<p>Parts such as memory and disks can be installed in a machine by scanning. The app then shows what is inside each machine, and in which machine each part is. When the machine is lent, its parts go with it. Admins, Managers and Staff install and take out. An Admin switches the module on under ${g.path('Settings', 'Modules', 'Installed Parts')}.</p>
<p>A machine is a reusable item with a ${g.see('serial-numbers', 'serial number')}, or the own machine of a client. A machine can be inside another one, for example a disk in an adapter and the adapter in a laptop.</p>

${g.part(null, 'Installing parts')}
${g.steps([
    html`Scan the machine and tap ${g.w('Install parts')}. The button is also beside each piece when the item is open.`,
    'Scan the parts, one after the other.',
    html`Tap the big button, for example ${g.w('Install {0} in {1}', 3, 'Laptop T14 (S/N 5CG123)')}.`,
])}
<p>Or tap ${g.w('Scan several')}, scan the parts first and then the machine into the field ${g.w('Where to')}. The number can also be typed there; press <kbd>Enter</kbd> after it.</p>
<p>With the module ${g.w('Scan Views')} there is ${g.see('scan-tasks', 'a view of its own')} for installing and taking out.</p>
<p>A consumable, such as thermal paste, is used up when it is installed.</p>
<p>Parts that go into a machine with a client stay there. If the client gives some of them back, an Admin can switch on ${g.w('Ask whether parts stay or come back')} in the settings of the module. The app then asks once for the whole list, and ${g.path('Reports', 'Checked Out')} shows what is ${g.w('Expected back')}. Such a part is never overdue. When the machine is back, the part is simply installed in it.</p>

${g.part(null, 'A machine without a serial number')}
<p>Scan the item and tap ${g.w('Install parts')}. Choose one of the pieces with a number, or scan or type the number of the machine under ${g.w('Another one')}. If the pieces without a number are at different places, the app asks where this one is, for example ${g.w('It was on the shelf')} or ${g.w('This is the one from {0}', 'Anna Berger')}. The number is saved, and the quantity stays as it is.</p>

${g.part(null, "Clients' machines")}
<p>A machine that belongs to a client is not in the inventory. It has only a name, a number and its client. There are three ways to add one:</p>
<ul>
    <li>Scan its number into ${g.w('Where to')}. If nobody knows the number, the app asks whether it is a client's machine.</li>
    <li>Tap ${g.w("Client's machine")} beside ${g.w('Where to')}.</li>
    <li>Open the client under ${g.w('Clients')} and click ${g.w('Add machine')}. The window of the client also lists what is inside.</li>
</ul>
<p>Later, scanning its number shows the machine and its parts. Admins and Managers can change or delete it in the window of the client. It can only be deleted when it is empty.</p>

${g.part(null, 'Taking parts out')}
<p>Scan the part, or open it from the list of the machine, and tap ${g.w('Take Out')}. It is available again. To take out several, use ${g.w('Scan several')} and leave ${g.w('Where to')} empty, or scan the shelf they go to.</p>

${g.part(null, 'Lost machines')}
<p>If a machine is marked lost, its parts say ${g.w('Installed in {0} (lost)', '…')}. When it is found again, they are where the machine is. A lost machine with parts inside cannot be written off. Take the parts out first, or mark them lost and write them off.</p>

${g.part(null, 'Machines in a kit or in maintenance')}
<ul>
    <li><strong>In a kit:</strong> For ${g.see('kits', 'a kit')} the app counts only quantities. It does not know which machine went out with it, so the machine and its parts still show the shelf until the number of the machine is scanned.</li>
    <li><strong>In maintenance:</strong> ${g.see('maintenance')} counts pieces too. Machine and parts say that they are in maintenance only when no other piece can be meant. Otherwise they show the shelf.</li>
</ul>

${g.part(null, 'Memory and disks as reusable items')}
<p>Only a reusable item stays listed in the machine and can come out again. A consumable is gone after installing. So memory, disks and other parts that may be used again should be reusable items.</p>
<p>To change a consumable, an Admin or Manager opens it, clicks ${g.w('Edit')} and then ${g.w('Convert to {0}', 'Reusable')}, see ${g.see('changing-type')}. The quantity stays. What was used up before is not listed in any machine.</p>
${g.note('Switching the module off hides only the buttons for installing and adding. What is installed is still shown and can be taken out.')}`,
    },
    software: {
        title: 'Software and Licences',
        body: (g) => html`
<p>The page ${g.w('Software')} keeps which software and which licences there are, with their end, so that nothing runs out unnoticed. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Software')}. Everybody can look things up. Admins and Managers add, change and delete entries, and only they see the notes. Staff put them on devices and take them off.</p>
<ul>
    <li>${g.w('Licence')}: has a number of ${g.w('Seats')} and, if wanted, a key. Two licences can have the same name, for example after a second purchase.</li>
    <li>${g.w('Software')}: has neither. Each version is an entry of its own, such as "Debian 12" and "Debian 13", so its ${g.w('End of life')} is entered once.</li>
</ul>

${g.part(null, 'Adding an entry')}
${g.steps([
    html`Open ${g.w('Software')} and click ${g.w('Add software')} or ${g.w('Add licence')}.`,
    html`Type the ${g.w('Name')} and, if known, the ${g.w('Version')}. A licence also needs its ${g.w('Seats')}.`,
    'If known, choose the end. That is the last good day.',
    html`If something has to be looked at regularly, such as security updates, fill in ${g.w('Repeat check every')}. Without a day under ${g.w('Next check on')} the first check is counted from today.`,
    html`Click ${g.w('Save')}.`,
])}
<p>An entry cannot be turned from software into a licence later, or the other way round.</p>

${g.part(null, 'Which devices can have software')}
<p>A device is a piece with a serial number. It can have software and licences once its category is ticked. An Admin or Manager does that under ${g.path('Settings', 'Categories')} with ${g.w('Its devices can have software')}. No category is ticked at first. When the tick is taken away, what is on a device stays there and can still be taken off.</p>

${g.part(null, 'Putting something on a device')}
<ul>
    <li><strong>At the device:</strong> scan its serial number, or open the item and the piece there. Click ${g.w('Add')} below ${g.w('Software')}. Type the name and version of a software, or choose a licence that has a free seat.</li>
    <li><strong>For several devices:</strong> open the entry on the page ${g.w('Software')} and scan one device after the other into ${g.w('Put on a device')}. The name of an item works there too. If several devices are meant, the window asks ${g.w('Which one?')}</li>
</ul>
<p>Each device with a licence uses one of its seats. ${g.w('With free seats')} on the page shows the licences that have some left. When a device is removed or written off, its seats are free again. If it comes back later, it has its software and licences again, even if more seats are then used than there are.</p>
<p>${g.w('Take off')} removes the entry from this device only. The quantity of an item never changes by any of this.</p>

${g.part(null, 'After an update')}
<p>Click ${g.w('Change version')} at the device and enter the new version. To update several devices, open the entry of the old version, click ${g.w('Change version')} there and tick the devices. A repeated check goes along if the new version has none. An old version that no device has any more disappears by itself, unless an end or notes were entered for it.</p>

${g.part(null, 'What runs out')}
<p>The list shows the earliest end first. ${g.w('Expiring soon')} appears 30 days before the end. Another number of days can be entered for each entry. ${g.w('Expired')} or ${g.w('Everything')} at the right shows what is over. Search by name or version. ${g.w('Not entered')} means that nobody has entered the end of a software yet. ${g.w('Without an end date')} lists the software on devices for which that is so, and ${g.w('On no device')} the software that no device has.</p>
<p>${g.w('Due')} lists what needs something done now: an end that is near or past, and a regular check whose day has come. The same is on the page ${g.see('dashboard', g.w('Dashboard'))} and in the ${g.see('email-notifications', 'summary by email')}. Software that no device has is left out. In the window of the entry:</p>
<ul>
    <li>${g.w('Mark as checked')} reports the regular check as done. The next one is counted from today. Everybody except Viewers can do that.</li>
    <li>${g.w('Renew')} gives the entry a later end. It stays on its devices. For a licence, a new key and another number of seats can be entered at the same time. Admins and Managers do that.</li>
    <li>${g.w('No more reminder')} is for an end that needs nothing done, for example because the licence is no longer needed. It holds for this end only. ${g.w('Remind again')} takes it back. Admins and Managers do that.</li>
</ul>

${g.part(null, 'Messages and the report')}
<p>What is due also comes as a message, once a day from 07:00: ${g.see('notifications', 'on the phone')}, ${g.see('email-notifications', 'by email')} or ${g.see('webhooks', 'to another system')}. An end is reported when it comes near and once more when it is past. A check is reported once, however long it waits. If a message reached nobody, it comes again the next morning.</p>
<p>What is already due when the module is switched on is not reported. It is on the ${g.w('Dashboard')}. The same goes for the update that brought these messages.</p>
<p>${g.path('Reports', 'Software')} lists all entries with their devices, to filter, print and save as a file, see ${g.see('reports')}.</p>

${g.part(null, 'The licence key')}
<p>Only Admins and Managers can see a key. Click ${g.w('Show key')} in the window of the licence, then ${g.w('Copy')} or ${g.w('Hide key')}. ${g.see('audit-history')} records who had it shown, but never the key itself. When a licence is changed, an empty field keeps the key. ${g.w('Remove key')} deletes it.</p>
<p>When a licence is added, changed or renewed, the key can also be scanned into its field. The other fields there and the search of this page take no scan.</p>
${g.note(html`The keys are stored encrypted. Only the file <code>licence.key</code> in the data folder of the server makes them readable. Whoever looks after the server should keep a copy of it, see ${g.see('database')}. Without the file the keys can only be entered again.`)}`,
    },
    seals: {
        title: 'Seals on Cases and Servers',
        body: (g) => html`
<p>A case that was packed completely can get a seal with a number. As long as the seal is intact, nobody has to look inside to know that everything is there. The app keeps the number, and at each return it asks whether the seal is intact. An Admin switches the module on under ${g.path('Settings', 'Modules', 'Seals')}. Admins, Managers and Staff seal, look at seals and open them. Everybody else can see them.</p>

${g.part(null, 'Which cases can have a seal')}
<p>A seal belongs to one piece of a reusable item with a ${g.see('serial-numbers', 'serial number')}, such as a case or a server. A case that is prepared again and again should be such an item, with its contents as ${g.see('installed-parts', 'installed parts')}. The app then knows what is in which case.</p>
<p>A ${g.see('kits', 'kit')} cannot have a seal. It is only a list of what belongs together and does not say which case is meant.</p>

${g.part(null, 'Sealing')}
${g.steps([
    'Fill the case and put the seal on it.',
    html`Scan the serial number of the case, or open the item and find the case under ${g.w('Serial numbers')}.`,
    html`Click ${g.w('Seal')} and scan or type the number of the seal. Every seal needs a number that was never used before.`,
])}
<p>That is possible while the case is on the shelf, in check or set aside in a prepared order. If the number was mistyped, ${g.w('Wrong number')} takes it back for 10 minutes, as long as nothing else happened with the case.</p>
${g.note('Consumables inside are not counted, because they are gone from the stock once they are installed. Check them before sealing.')}

${g.part(null, 'Printing seals')}
<p>The app can also give the number and print the seal as a label, with the case it belongs to, a code to scan and a note. First seal, then print, then stick:</p>
${g.steps([
    html`Fill and close the case, click ${g.w('Seal')} and then ${g.w('Next number')}. The app takes the next free number, for example <code>SEAL-00012</code>.`,
    html`Click ${g.w('Print seal label')}. The ${g.w('Barcode Sheet')} opens with this label selected. Click ${g.w('Print')} there, see ${g.see('labels')}.`,
    'Stick the label on the case at once, so that it closes the lid.',
])}
<p>${g.w('Print seal label')} is there for Admins and Managers while the modules ${g.w('Reports')} and ${g.w('Labels')} are on. The ${g.w('Barcode Sheet')} lists every seal that is on a case now under ${g.w('Seals')}, where Viewers can print it too.</p>
<p>The note says ${g.w('When broken, check it. Never re-seal.')} An Admin can write another one under ${g.path('Settings', 'Modules', 'Seals')}. A label lower than 22 mm, or a very small one with a QR code, has no room for it.</p>
${g.warn(html`If a number was taken back with ${g.w('Wrong number')}, tear up its label. ${g.w('Next number')} gives that number again.`)}

${g.part(null, 'When a case comes back')}
<p>The app asks ${g.w('Is seal {0} on it and intact?', 'A-1042')} Compare the number on the case with the one in the question. Another number counts as broken.</p>
<ul>
    <li>${g.w('Yes, intact: into stock')}: the case is available again at once.</li>
    <li>${g.w('No, broken')}: the seal has ended, and the case goes into check at a ${g.see('check-places', 'check place')}. Nobody can hand it out until somebody has looked inside. ${g.w('Add a note')} says what is missing.</li>
</ul>
<p>The label of the seal can be scanned while the question is open. The app then says whether it is the right number, but the answer is still given with a button. There has to be at least one check place while something is sealed.</p>
<p>In a list, for example in ${g.see('scan-several')}, each sealed case has its number in its row. Choose ${g.w('Intact')} or ${g.w('Broken')} there. The list can only be booked when every sealed case has an answer. The broken ones go into check, all others where the list goes. In a list that goes to a check place, the intact ones go back into stock, unless ${g.w('Needs a check')} is switched on in the row.</p>
<p>A case with a broken seal cannot be installed in another device. ${g.w('Return, into check')} in its row returns it on its own, and the rest of the list stays.</p>

${g.part(null, 'After a broken seal')}
${g.steps([
    html`Open the case. It is on the page ${g.see('dashboard', g.w('Dashboard'))} under ${g.w('In check')}, with ${g.w('Seal broken')}.`,
    'Look inside, refill or repair what is needed, and install new parts by scanning.',
    html`Put a new seal on it, click ${g.w('Seal')} and scan its number.`,
    html`Click ${g.w('OK, back to stock')}.`,
])}
<p>With the module ${g.w('Scan Views')} all of this can also be done in ${g.see('scan-tasks', g.w('Review'))}: open the case there and follow the same steps.</p>
<p>If something has to be ordered first, the case just stays in check, with a note. If ${g.w('No, broken')} was a mistake, ${g.w('Seal is intact after all')} takes it back for 10 minutes, as long as nothing in the case was changed. The case then stays in check until ${g.w('OK, back to stock')} is clicked.</p>

${g.part(null, 'Opening a seal')}
<p>As long as a case is sealed, no part can be installed in it, taken out or marked lost. The app says so and offers ${g.w('Open seal')} right there, in a list in the row. The number cannot be used again. If a seal is opened while the case is with somebody, the case goes into check when it comes back, whatever is chosen for it. An opened case on the shelf can still be handed out. The list and the scan then say ${g.w('Seal opened')}.</p>

${g.part(null, 'What the app says about a seal')}
${g.table(['It says', 'It means'], [
    [g.w('Sealed'), 'The seal is on it, and somebody looked at it after the last return.'],
    [g.w('Seal not checked'), 'The case came back, or something about it changed, and nobody was asked about the seal. That happens while the module is off, with a kit, or when the machine it is in comes back.'],
    [g.w('Seal broken'), 'It was found broken. The case has no new seal yet.'],
    [g.w('Seal opened'), 'Somebody opened it on purpose. The case has no new seal yet.'],
])}
<p>${g.w('Check seal')} says that somebody looked at the seal, without a return. ${g.w('Earlier seals')} lists every seal the case ever had. Scanning the number of a seal finds its case. With an old number the app adds ${g.w('This seal number is no longer valid.')}</p>

${g.part(null, 'What a seal cannot tell')}
<ul>
    <li><strong>The label itself:</strong> a label on ordinary paper can be taken off without a trace. A real seal needs material that breaks.</li>
    <li><strong>A kit by quantity:</strong> a sealed case is not handed out with a kit. If that happened while the module was off, the app does not know which case it was.</li>
    <li><strong>Changes the app cannot see:</strong> after the item of a part was deleted, or a consumable was put in while the module was off, ${g.w('Seal not checked')} does not appear.</li>
    <li><strong>After a restored backup:</strong> the app does not know the numbers that were used since that backup. Look at the sealed cases, and seal those the app shows differently again with new numbers. ${g.w('Next number')} would also give numbers that are on cases already. Before using it, type a number above all of them once, for example <code>SEAL-00500</code>. The app counts on from there.</li>
</ul>`,
    },
};
