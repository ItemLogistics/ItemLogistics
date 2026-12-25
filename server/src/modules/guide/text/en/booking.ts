// The user guide in English, chapter "Lending and using" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const booking: ChapterText<'booking'> = {
    title: 'Lending and using',
    checkout: {
        title: 'Check Out & Check In',
        body: (g) => html`
<p>Reusable items support check-out and check-in workflows. Admins, Managers and, on the ${g.see('terminal', g.w('Terminal'))}, Staff can check out and check in; only Admins and Managers can mark items lost, found or written off. Viewers can open an item's detail screen and see the Active Checkouts list (who has what, for how long) but cannot change anything.</p>

${g.part(null, 'Checking out')}
${g.steps([
    'Click any item row to open its detail screen',
    html`In the ${g.w('Check Out')} section, type a name in the ${g.w('Client')} field. Matching clients from your list appear as you type - select one, or pick ${g.w('Create "{0}"', '[name]')} to add a new client on the spot`,
    'Set the quantity (default 1) and optional notes',
    html`Click ${g.w('Check Out')}`,
])}
${g.note(html`A client name is required to check out an item. If the person is not in your client list yet, just type their name and choose ${g.w('Create "{0}"', '[name]')} from the suggestions.`)}
<p>The item's Available Quantity decreases immediately. The checkout appears under ${g.w('Active Checkouts')} in the detail screen, showing the person's name and how many days the item has been out.</p>

${g.part(null, 'Checking in')}
${g.steps([
    'Click the item row to open its detail screen',
    html`Under ${g.w('Active Checkouts')}, find the record`,
    html`Click ${g.w('Check In')}`,
])}
${g.note(html`You can also check in what is overdue directly on the ${g.see('dashboard')}, with the button in its row.`)}
<p>Items that must be looked at before they go out again can wait at a ${g.see('check-places', 'check place')} first.</p>

${g.part(null, 'Marking as lost')}
<p>If an item is not returned, click ${g.w('Mark Lost')} on the checkout record. The quantity is removed from the available count and appears in the Lost Items report.</p>

${g.part(null, 'Marking a lost item as found')}
<p>If a previously lost item turns up, open the item's detail screen. A ${g.w('Lost Items')} section appears below Active Checkouts, showing each lost record. Click ${g.w('Mark Found')} - the quantity is restored to available stock and the record is removed from the Lost Items report.</p>

${g.part(null, 'Writing off a lost item')}
<p>If a lost item will not come back, click ${g.w('Write off')} next to Mark Found. After a confirmation the total quantity goes down, and the available number stays the same. This cannot be undone. If the item turns up after all, raise its quantity. The record stays in the client's history with the date and the name of the person who wrote it off, and ${g.path('Reports', 'Lost Items', 'Written off')} lists it.</p>`,
    },
    consumables: {
        title: 'Consumables',
        body: (g) => html`
<p>Consumable items track stock levels using a single ${g.w('Adjust Stock')} control. Requires Admin or Manager role; Staff can consume on the ${g.see('terminal', g.w('Terminal'))}. Viewers can see quantities but the adjust buttons are not shown to them.</p>

${g.part(null, 'Consuming and restocking')}
${g.steps([
    'Click the item row to open its detail screen',
    html`In the ${g.w('Adjust Stock')} control, set the quantity and optional notes`,
    html`Click the <strong>−</strong> button to consume (use) stock, or the <strong>+</strong> button to add stock`,
])}
<p>The ${g.w('In Stock')} figure briefly flashes red when stock is consumed or green when stock is added, so you get instant confirmation without the screen jumping. Both operations are recorded in the activity log.</p>`,
    },
    clients: {
        title: 'Clients',
        body: (g) => html`
<p>The ${g.w('Clients')} page lets you keep a list of the people who borrow items. Every checkout is linked to a client so you always know who has what.</p>

${g.part(null, 'Viewing clients')}
<p>Click ${g.w('Clients')} in the top navigation bar. The list shows each client's name, customer number, phone number, date of birth, and address. Use the search box to find someone by name, phone or customer number. Click any row to see their full details.</p>

${g.part(null, 'Importing clients from a CSV file')}
<p>Admins and Managers can add many clients at once. On the ${g.w('Clients')} page click ${g.w('Import')} and choose a CSV file whose first row is a header:</p>
${g.code('FirstName,LastName,Number,Phone,Email,DateOfBirth,Address,Notes')}
<p>Only a name is required, and a single ${g.file('Name')} column works in place of first and last name. Dates of birth look like <code>1990-04-02</code>, <code>4/2/1990</code> (month first) or <code>2.4.1990</code> (day first). A client whose name is already on file is skipped, so importing the same file twice does not create duplicates. ${g.file('Number')} is the customer number. The separator and the encoding of the file can be the same as in the ${g.see('csv', 'import of items')}. Rows that cannot be read, or with a customer number that already belongs to someone else, are reported by row number and the rest still import. The German names ${g.file('Vorname')}, ${g.file('Nachname')}, ${g.file('Kundennummer')} (or ${g.file('Nummer')}), ${g.file('Telefon')}, ${g.file('E-Mail')}, ${g.file('Geburtsdatum')}, ${g.file('Adresse')} and ${g.file('Notizen')} work too, and the message after the import names the columns that were not used.</p>

${g.part(null, "Viewing a client's checkout history")}
<p>Click any client row to open their contact card. Below the contact details (phone, email, address, etc.) you will see a ${g.w('Checkout History')} section listing every item that client has ever borrowed. The buttons above the list show everything or only one status, each with its number. Each row shows the item, the quantity, when it was checked out, and the status with the day it ended. Job number and kit are named below the item, and the serial number of a single piece. ${g.w('Export CSV')} saves the list as you filtered it.</p>
<ul>
    <li>${g.w('Checked out')} - still with the client</li>
    <li>${g.w('Returned')} - checked back in</li>
    <li>${g.w('Lost')} - marked as lost</li>
</ul>
<p>Consumables are listed under ${g.w('Used')} if the client was picked when they were used, see ${g.see('pick-client')}. What came back unused with a kit is not counted.</p>
<p>If a client has never borrowed anything, the history section is not shown.</p>

${g.part(null, 'Adding a client')}
<p>Click ${g.w('Add Client')} (Admin or Manager only). Fill in at least the first name, then optionally add a last name, customer number, phone, date of birth, address, and notes. Click ${g.w('Save')}.</p>

${g.part(null, 'Editing a client')}
<p>Click any client row to open their details, then click ${g.w('Edit')}. You can update any field. Click ${g.w('Save')} when done.</p>

${g.part(null, 'Customer numbers')}
<p>A client can have a customer number. Type your existing number or scan it. Upper and lower case make no difference, and the same number cannot be given to two clients. Every client field finds a client by the number as well as by name.</p>

${g.part('pick-client', 'Picking the client first')}
<p>To hand out several items to one client, pick the client before you scan. This works on the ${g.see('terminal', g.w('Terminal'))} and in the scan window:</p>
${g.steps([
    html`Scan the customer number, or click ${g.w('Pick a client first')} and type a name. The bar ${g.w('For: {0}', '…')} shows who is picked.`,
    html`Scan an item and click ${g.w('Check out to {0}', '…')}. Consumables that you use are recorded for the client too. Then scan the next item.`,
])}
<p>You can also scan the item first and the customer number after it. The client stays picked until you click the ✕ in the bar or scan another customer number, or until nothing was scanned or booked for 10 minutes. If you click the ✕ while a scanned customer number is still being looked up, its answer is ignored and the message says so; a client you pick by hand in the meantime stays. If a code belongs to an item and to a client, you are asked which one you mean.</p>
<p>On the Terminal you can also scan all the items first and book them with one tap, see ${g.see('scan-several')}.</p>

${g.part(null, 'Deleting a client')}
<p>Click the trash icon on the client row and confirm. Requires Admin or Manager role.</p>

${g.part(null, 'Creating a client during checkout')}
<p>If you are checking out an item and the person is not in the client list yet, type their name in the ${g.w('Client')} field and select ${g.w('Create "{0}"', '[name]')} from the dropdown. A client record is created automatically so you can continue without leaving the checkout flow.</p>`,
    },
};
