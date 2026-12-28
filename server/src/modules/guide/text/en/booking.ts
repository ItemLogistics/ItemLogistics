// The user guide in English, chapter "Lending and using" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const booking: ChapterText<'booking'> = {
    title: 'Lending and using',
    checkout: {
        title: 'Checking out and returning',
        body: (g) => html`
<p>Reusable items are checked out to a client and come back later. Admins, Managers and Staff check out and return. Viewers only see who has what. For consumables see ${g.see('consumables')}, for kits see ${g.see('kits')}.</p>

${g.part(null, 'Checking out')}
${g.steps([
    'Scan the item, or click it in a list. It opens.',
    html`Type a name or a customer number into the field ${g.w('Client')}, and choose the client from the list.`,
    html`Set ${g.w('Qty')}. Notes are optional.`,
    html`Click ${g.w('Check Out')} or press Enter.`,
])}
<p>If the client is not in the list yet, choose ${g.w('Create “{0}”', '…')} below the field. For several items in a row for one client, see ${g.see('pick-client')}.</p>
<p>The pieces are no longer available now. ${g.w('Active Checkouts')} shows who has them, and for how many days.</p>
<p>If the pieces of an item have ${g.see('serial-numbers', 'serial numbers')}, first choose the piece: scan its number, or click ${g.w('Check Out')} beside it in the list ${g.w('Serial numbers')}. Then choose the client and check out as above. The quantity is always 1.</p>

${g.part(null, 'Returning')}
${g.steps([
    'Scan the item, or click it in a list.',
    html`Find the client under ${g.w('Active Checkouts')}. ${g.w('Show all {0}', '…')} shows the rest of a long list.`,
    html`If something is worth noting, write it into ${g.w('Notes')} beside the entry.`,
    html`Click ${g.w('Check In')}.`,
])}
<p>What is overdue can also be returned on the ${g.see('dashboard', g.w('Dashboard'))}, with the button in its row. If only some of the pieces come back, return them with ${g.see('scan-several')}. An item that has to be looked at first can wait at ${g.see('check-places', 'a check place')}. ${g.w('OK, back to stock')} releases it.</p>
<p>If ${g.w('Check In')} was clicked by mistake, click ${g.w('Undo')} in the message at once. The message disappears after a few seconds. After a return on the ${g.w('Dashboard')}, the button stays in the row while the page is open, for ten minutes at most. There is no ${g.w('Undo')} for the parts of a kit. In the scan window and on the ${g.w('Terminal')} it is there only for a piece with a serial number.</p>

${g.part(null, 'When something is lost')}
<p>If an item does not come back, an Admin or Manager clicks ${g.w('Mark Lost')} beside the checkout and confirms the question. The pieces then move from ${g.w('Active Checkouts')} to ${g.w('Lost Items')}. Two buttons are there for what happens next:</p>
<ul>
    <li>${g.w('Mark Found')}: the item turned up. It counts as checked out to the same client again. If it is back on its shelf, also click ${g.w('Check In')}.</li>
    <li>${g.w('Write off')}: the item stays lost. The total quantity goes down by these pieces. If the item has pieces with a serial number that are free, the app asks first which piece it is.</li>
</ul>
${g.warn('Writing off cannot be undone. If the item turns up after all, raise its quantity by hand.')}
<p>${g.path('Reports', 'Lost Items')} shows what is lost and what was written off. A broken piece is not lost: it can be written off directly, see ${g.see('broken-pieces')}.</p>`,
    },
    consumables: {
        title: 'Using up and refilling',
        body: (g) => html`
<p>Consumables are used up and do not come back, for example cable ties or batteries. Admins, Managers and Staff take them from the stock. Only Admins and Managers refill.</p>

${g.part(null, 'Using up')}
${g.steps([
    'Scan the item, or click it in a list. It opens.',
    html`Set ${g.w('Qty')} under ${g.w('Adjust Stock')}. Notes are optional.`,
    html`Click ${g.w('Consume stock')} or press Enter.`,
])}
<p>To record who the pieces are for, choose the client before with ${g.w('Pick a client first')}. They are then listed in the history of the client.</p>

${g.part(null, 'Refilling')}
${g.steps([
    'Open the item.',
    html`Set ${g.w('Qty')} to the number of new pieces.`,
    html`Click ${g.w('Refill')}.`,
])}
<p>The number under ${g.w('In Stock')} changes at once. When it falls to the minimum quantity, the item is shown as ${g.w('Low Stock')}. The ${g.see('dashboard', g.w('Dashboard'))} lists such items, with the button ${g.w('Refill')} in the row.</p>`,
    },
    clients: {
        title: 'Clients',
        body: (g) => html`
<p>The page ${g.w('Clients')} lists everyone who borrows something. Everybody can look things up there. Admins and Managers add, change, import and delete clients.</p>

${g.part(null, 'Finding a client')}
<p>Search by name, phone or customer number. A click on a row opens the client with all details. Tap the phone number to call.</p>

${g.part(null, 'What a client had')}
<p>${g.w('Checkout History')} in the window of the client lists every checkout. It is missing as long as there is none. The buttons above the list show only one kind:</p>
<ul>
    <li>${g.w('Checked out')}: still with the client</li>
    <li>${g.w('Returned')}: came back</li>
    <li>${g.w('Lost')} and ${g.w('Written off')}: did not come back</li>
    <li>${g.w('Used')}: consumables that were recorded for the client</li>
</ul>
<p>${g.w('Export CSV')} saves what the list shows.</p>
${g.picture('client', 'The window of a client with the items that are checked out and those that came back')}

${g.part('pick-client', 'Picking the client first')}
<p>To hand out several items to one client, pick the client before the items. This works for Admins, Managers and Staff, also on the ${g.see('terminal', g.w('Terminal'))}.</p>
${g.steps([
    html`Scan the customer number, or type the name into the field at the top and click the client. On the ${g.w('Inventory')} page the field searches the items first, so scan the number there or use another page. In the scan window and on the Terminal, use ${g.w('Pick a client first')}. The bar ${g.w('For: {0}', '…')} then shows the client.`,
    'Scan an item. The client is filled in already.',
    html`Set the quantity and click ${g.w('Check Out')}, or ${g.w('Consume stock')} for a consumable. In the scan window, ${g.w('Check out to {0}', '…')} is the button for this.`,
    'Go on with the next item. At the end, click the ✕ in the bar.',
])}
<p>Another customer number changes the client. After 10 minutes without a scan or a booking, the client is released by itself. The customer number can also be scanned after the item: that item and all that follow are then for this client. If a code belongs to an item and to a client, the app asks which one is meant.</p>

${g.part(null, 'Adding or changing a client')}
${g.steps([
    html`Click ${g.w('Add Client')}. To change a client, click the row and then ${g.w('Edit')}.`,
    'Enter the first name. All other fields are optional.',
    html`Click ${g.w('Save')}.`,
])}
<p>No two clients can have the same ${g.w('Customer number')}. Upper and lower case make no difference. While checking out, Staff can add a client by name too.</p>

${g.part(null, 'Importing clients')}
${g.steps([
    'Prepare a CSV file. Its first row names the columns.',
    html`Click ${g.w('Import')} and choose the file.`,
    html`Click ${g.w('Import')} in the window and read the message.`,
])}
${g.code('FirstName,LastName,Number,Phone,Email,DateOfBirth,Address,Notes')}
<p>Only a name is required. A single column ${g.file('Name')} works too. ${g.file('Number')} is the customer number. The German names of the columns are ${g.file('Vorname')}, ${g.file('Nachname')}, ${g.file('Kundennummer')} or ${g.file('Nummer')}, ${g.file('Telefon')}, ${g.file('E-Mail')}, ${g.file('Geburtsdatum')}, ${g.file('Adresse')} and ${g.file('Notizen')}.</p>
<ul>
    <li>Dates of birth can be written as <code>1990-04-02</code>, <code>4/2/1990</code> (month first) or <code>2.4.1990</code> (day first).</li>
    <li>A client whose name is on file already is skipped.</li>
    <li>The message names the rows that were not imported and the columns that were not used. All other rows are imported.</li>
    <li>What separates the columns, and how the file is saved, is described under ${g.see('csv')}.</li>
</ul>

${g.part(null, 'Deleting a client')}
<p>Click the row, then ${g.w('Delete')}, and confirm. Checkouts keep the name of the client.</p>`,
    },
};
