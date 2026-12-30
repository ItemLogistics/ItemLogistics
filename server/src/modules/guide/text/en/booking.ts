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
<p>If the client is not in the list yet, choose ${g.w('Create “{0}”', '…')} below the field. For several items in a row for one client, see ${g.see('pick-client')}, for a whole pile ${g.see('scan-tasks')}.</p>
<p>The pieces are no longer available now. ${g.w('Active Checkouts')} shows who has them, and for how many days.</p>
<p>If the pieces of an item have ${g.see('serial-numbers', 'serial numbers')}, first choose the piece: scan its number, or click ${g.w('Check Out')} beside it in the list ${g.w('Serial numbers')}. Then choose the client and check out as above. The quantity is always 1.</p>

${g.part(null, 'Returning')}
${g.steps([
    'Scan the item, or click it in a list.',
    html`Find the client under ${g.w('Active Checkouts')}. ${g.w('Show all {0}', '…')} shows the rest of a long list.`,
    html`If something is worth noting, write it into ${g.w('Notes')} beside the entry.`,
    html`Click ${g.w('Check In')}.`,
])}
<p>What is overdue can also be returned on the ${g.see('dashboard', g.w('Dashboard'))}, with the button in its row. If only some of the pieces come back, return them with ${g.see('scan-several')}. For a whole pile there is the view ${g.see('scan-tasks', g.w('Check In'))}. An item that has to be looked at first can wait at ${g.see('check-places', 'a check place')}. ${g.w('OK, back to stock')} releases it.</p>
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
<p>What is set aside for the client and not handed over yet stands above it, under ${g.w('Prepared Orders')}. A click on one opens it, see ${g.see('prepared-orders')}.</p>
<p>While the module for ${g.see('contracts', 'contracts')} is on and there are any, the window also shows what is agreed with the client. Admins and Managers add more there.</p>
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
    'prepared-orders': {
        title: 'Prepared orders',
        body: (g) => html`
<p>With a prepared order, items for a client are set aside some days before they are handed over. Nobody else can take them until then. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Prepared Orders')}. Admins, Managers and Staff work with prepared orders. Viewers can look at them.</p>

${g.part(null, 'Making a prepared order')}
${g.steps([
    html`Open ${g.w('Prepared Orders')} and click ${g.w('New prepared order')}.`,
    html`Choose the client under ${g.w('For')}, or type a name.`,
    html`If it helps, write under ${g.w('Wanted')} what the client asked for, and choose the ${g.w('Location')} where the things will stand. Its label can be scanned into the field.`,
    html`Choose under ${g.w('Review on')} the day on which somebody should look at it again.`,
    html`Click ${g.w('Save')}.`,
])}

${g.part(null, 'Setting items aside')}
<p>Once the order is saved, scan one label after the other. Each scan sets one piece aside at once. An item can also be typed into the field, or its label read with the camera.</p>
<ul>
    <li><strong>Several of the same kind:</strong> scan the label once for each piece, or type the number beside the answer and click ${g.w('Set')}.</li>
    <li><strong>With a serial number:</strong> scan the number of the piece. If the app cannot know where the piece was, it asks. The question stays until it is answered, and scanning can go on.</li>
    <li><strong>In check:</strong> a piece with a serial number is released from its check place, and the answer says where it was.</li>
    <li><strong>Too much:</strong> ${g.w('Put back')} beside the line returns it to its usual place.</li>
</ul>
<p>Tick ${g.w('Ready to hand over')} when everything is there. Putting something back removes the tick.</p>
${g.note(html`What is set aside is not available, but it is not checked out either: it is never overdue as a checkout. The item, the scan window and the reports say in which prepared order it is. To book it, click ${g.w('Open prepared order')} there.`)}

${g.part(null, 'Handing over')}
${g.steps([
    html`Open the prepared order and click ${g.w('Hand over')}.`,
    'Check the client and the lines. To hand over only a part, remove ticks or lower the numbers. The rest stays in the prepared order.',
    html`Click ${g.w('Hand over')} again.`,
])}
<p>Reusable items are now ordinary checkouts of the client, see ${g.see('checkout')}. Consumables count as used from now on. If nothing is left in the prepared order, it has ended. ${g.w('Ended')} above the list shows the last 100 of these, with what was in them.</p>

${g.part(null, 'If nobody comes for it')}
<p>From the day of the review on, the prepared order stands at the top of the list, with ${g.w('Review today')} and later ${g.w('Overdue')}. The ${g.see('dashboard', g.w('Dashboard'))} shows it under ${g.w('Overdue prepared orders')}. Choose a later day, or end it: ${g.w('Cancel prepared order')} puts everything back to its usual place. Another location can be chosen for what comes back. Only pieces with a serial number get it, and at a check place all reusable items go into check. Parts that are installed in a machine stay installed.</p>
<p>If a part was handed over before, the button is called ${g.w('Finish prepared order')}. What was handed over stays with the client.</p>

${g.part(null, 'Switching the module off')}
<p>Nothing new can be set aside then. As long as a prepared order is open, the page stays, so that it can be handed over or cancelled. For going back to an older version of the app, see ${g.see('updates')}.</p>`,
    },
    contracts: {
        title: 'Contracts',
        body: (g) => html`
<p>Some clients get more than hardware: maintenance, software updates or a promised response time. The page ${g.w('Contracts')} keeps what is agreed with each client. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Contracts')} and can give it another name there. The page, the menu and the window of a client then use that name. Everybody can look things up. Admins and Managers add, change and delete entries.</p>

${g.part(null, 'Adding an entry')}
${g.steps([
    html`Open ${g.w('Contracts')} and click ${g.w('Add entry')}.`,
    html`Choose the client, or scan the customer number.`,
    html`Type a ${g.w('Name')}, such as "Maintenance". Names that were used before are suggested.`,
    html`If known, fill in ${g.w('Number')}, ${g.w('Start')}, ${g.w('End')} and ${g.w('Notes')}.`,
    html`Click ${g.w('Save')}.`,
])}
<p>Without an end the entry runs until further notice. The client of an entry cannot be changed later. For a renewal, add a new entry. It can have the same name.</p>

${g.part(null, 'Choosing one at a checkout')}
<p>As soon as the client is known and has an entry that has not ended, a field with the name of the module appears below the client. Choose the entry the checkout belongs to, or leave it at ${g.w('No entry')}. A checkout is never held back because of it. For a client who is kept for the next items, the choice is kept too.</p>
<p>The field is there wherever something goes out: at an item and a kit, when scanning, on the Terminal and when a prepared order is handed over. Consumables on their own have none. Afterwards the entry is shown at the checkout, in the window of the client and on the dashboard.</p>

${g.part(null, 'What is out already')}
<p>Nothing has to come back for this. Admins, Managers and Staff can choose the entry later:</p>
<ul>
    <li>For one checkout, open the item and click ${g.w('Assign entry')} beside it. ${g.w('No entry')} takes the entry away again.</li>
    <li>For several at once, open the entry and click ${g.w('Assign checkouts')}. Tick what belongs to it and click ${g.w('Save')}.</li>
</ul>
<p>At a renewal, add the new entry first, then use ${g.w('Assign checkouts')} there. ${g.w('Out under it')} in the window of an entry shows what is with the client under it, and what was lost. ${g.w('Show in the report')} beside it lists all its checkouts, also the finished ones, for Admins, Managers and Viewers, see ${g.see('reports')}.</p>

${g.part(null, 'What still runs')}
<p>The list shows what has not ended, the earliest end first. What has ended stays at the top as long as something is still out under it. ${g.w('Ended')} or ${g.w('Everything')} at the right shows the rest. Search by name, number or client.</p>
<ul>
    <li>${g.w('Not started yet')}: the start is still to come</li>
    <li>${g.w('Active')}: runs today</li>
    <li>${g.w('Ends soon')}: ends within 30 days</li>
    <li>${g.w('Ended')}: the last day is over</li>
</ul>
<p>The window of a client shows its entries too, see ${g.see('clients')}. A click on one opens it.</p>
${g.note(html`If a client is deleted, its entries are deleted too. The question before that says how many there are. An entry that checkouts belong to cannot be deleted on its own. Give it an end instead.`)}`,
    },
};
