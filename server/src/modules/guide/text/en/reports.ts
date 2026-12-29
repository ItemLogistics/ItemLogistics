// The user guide in English, chapter "Reports and CSV" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const reports: ChapterText<'reports'> = {
    title: 'Reports and CSV',
    reports: {
        title: 'Reports',
        body: (g) => html`
<p>The reports show what is in stock, who has what, and what has happened. Admins, Managers and Viewers can open them.</p>
${g.steps([
    html`Click ${g.w('Reports')}. On a phone it is under ${g.w('Menu')}.`,
    'Choose the report on the left. On a phone, choose it in the field above the report.',
    'Narrow the list with the fields above it.',
])}
${g.table(['Report', 'What it shows'], [
    [g.w('Stock Levels'), html`All items with quantity, available number, location and expiry date. ${g.w('Low Stock Only')} shows only the items to reorder.`],
    [g.w('Checked Out'), 'Who has what, and for how long. Earlier checkouts are here too, see below.'],
    [g.w('Lost Items'), html`What is lost, and who had it last. ${g.w('Written off')} shows what was written off, when and by whom, also what ${g.see('broken-pieces', 'was not lost')}.`],
    [g.w('Take Inventory'), 'A list to print for counting the stock, see below.'],
    [g.w('Serial numbers'), html`Every piece with a serial number: where it belongs, its status and who has it. The report is there only while the module ${g.see('additional-number')} is on or there are ${g.see('conditions', 'conditions')}.`],
    [g.w('Software'), html`Which ${g.see('software', 'software and licences')} are on which device, see below. The report is there only while that module is on and has an entry.`],
    [g.w('Incomplete Kits'), html`Which ${g.see('kits', 'kits')} cannot be put together at the moment, and what is missing.`],
    [g.w('Reconciliation'), html`Returned kits whose consumables have not been counted yet. Admins and Managers count them with ${g.w('Reconcile')}. The report is there only while ${g.see('kits', 'the counting')} is switched on.`],
    [g.w('Expiry'), 'What has expired, and what expires within the next 90 days.'],
    [g.w('Barcode Sheet'), html`The ${g.see('labels', 'labels')} for items, locations and serial numbers.`],
    [g.w('Activity Log'), 'Who did what and when: the latest 500 entries, or all entries of a period.'],
    [g.w('Valuation'), html`What the stock is worth, see ${g.see('cost-valuation')}. Only for Admins and Managers.`],
    [g.w('Forecast'), html`When consumables will run out, see ${g.see('forecasting')}. Only for Admins and Managers.`],
    [g.w('Maintenance Due'), html`Items whose service is due or overdue, and items out for service, see ${g.see('maintenance')}.`],
    [g.w('Jobs'), html`What was used and lent for each job, see ${g.see('job-numbers')}.`],
    [g.w('Audit history'), html`Who changed what, with the old and the new value, see ${g.see('audit-history')}. Only for Admins.`],
])}
<p>Some reports belong to a ${g.see('modules', 'module')} and are there only while it is on.</p>

${g.part(null, 'Finding a checkout')}
${g.steps([
    html`Open ${g.path('Reports', 'Checked Out')}.`,
    html`Under ${g.w('Show')}, choose what to list: what is out now, what was returned, lost or written off, or ${g.w('Everything')}.`,
    html`Choose a client, or type into ${g.w('Item or person')}. A part of the name is enough. The SKU, serial number, location and job number work too, and so does the name of a ${g.see('contracts', 'contract')}.`,
    html`Click ${g.w('Apply')}.`,
])}
<p>The lists of finished checkouts start with the last 30 days. For an earlier time, change ${g.w('Ended from')} and ${g.w('To')}.</p>
<p>What is out for more than 7 days is marked as overdue. Pieces ${g.see('check-places', 'in check')} are never overdue.</p>
<p>As soon as there are ${g.see('contracts', 'contracts')}, a field with the name of that module lists what belongs to one of them, or to any with ${g.w('With any entry')}. What is ${g.w('Installed')} in a machine belongs to the same one as the checkout of the machine. After a part has come out, this is no longer known.</p>

${g.part(null, 'Counting the stock')}
${g.steps([
    html`Open ${g.path('Reports', 'Take Inventory')}. To count only a part, choose the type or the location. A shelf also brings what is in the boxes on it.`,
    html`Click ${g.w('Print')}. The paper has empty columns for the count and for notes.`,
    html`Count. As many pieces as under ${g.w('Available')} should be on the shelf.`,
    html`If a number is wrong, correct it in the item, see ${g.see('editing-items')}.`,
])}
<p>Some pieces have a shelf of their own. It is named below the location, with the number of pieces that belong there.</p>
<p>What is set aside in a ${g.see('prepared-orders', 'prepared order')} is not on the shelf. The list says ${g.w('Set aside: {0}', '…')} below ${g.w('Available')}. Count these pieces at the location of the prepared order. The quantity of a consumable is only what is on the shelf, so do not add to it what is set aside.</p>

${g.part(null, 'Software and licences in one list')}
<p>${g.path('Reports', 'Software')} has a row for each entry and each device it is on. An entry on no device has one row. ${g.w('Search')} finds the name of the entry, and also the device: its item, SKU, serial number, location and who has it. ${g.w('With free seats')} under ${g.w('Show')} lists the licences that can still be given out. What has expired and is on no device is listed only under ${g.w('Expired')} and ${g.w('Everything')}. The licence keys are not in the report.</p>

${g.part(null, 'Printing and saving as a file')}
<p>${g.w('Print')} prints the list as it is filtered, with all its pages. The active filter is printed above it.</p>
<p>${g.w('Export CSV')} saves the list as a file for a spreadsheet. The button is there on ${g.w('Checked Out')}, ${g.w('Lost Items')}, ${g.w('Serial numbers')}, ${g.w('Software')} and ${g.w('Jobs')}. On ${g.w('Lost Items')} the search field does not change the file. While its module is on, an Admin can also save the ${g.w('Audit history')} with it. The other reports have ${g.w('Export inventory (CSV)')}, which always saves all items, see ${g.see('csv')}.</p>

${g.part(null, 'Switching the reports off')}
<p>An Admin can switch the reports off under ${g.path('Settings', 'Modules', 'Reports')}. All reports then disappear, with the inventory export and the labels. Nothing is deleted, and the app keeps writing the activity log. The dashboard still shows the latest entries, and the window of a client still shows its checkouts.</p>`,
    },
    'audit-history': {
        title: 'Audit history',
        body: (g) => html`
<p>The audit history records who changed what and when, with the old and the new value. Nobody can edit an entry in the app. The module is on from the start.</p>

${g.part(null, 'Finding a change')}
${g.steps([
    html`As an Admin, open ${g.path('Reports', 'Audit history')}.`,
    html`Choose the time with ${g.w('From')} and ${g.w('To')}. The other fields narrow the list to a user, a kind of entry or an item.`,
    html`Click ${g.w('Apply')}.`,
])}
<p>Admins and Managers also find the changes of a single item: the window of the item has the tab ${g.w('History')}.</p>
<p>An entry also says where the change came from, such as the Terminal or a page. That is what the browser says of itself. The user is the account that was signed in. People who share a password share their entries too.</p>

${g.part(null, 'Checking that nothing was changed')}
<p>Each entry has a check value, made from its content and from the entry before it. So the check finds an entry that somebody changed or removed in the database file.</p>
${g.steps([
    html`As an Admin, open ${g.path('Settings', 'Modules', 'Audit History')}.`,
    html`Click ${g.w('Check now')}. With many entries this can take a minute.`,
    'Read the answer. It says how many entries were checked, and names the first entry with a fault. It also says when old entries were deleted.',
])}
<p>The check is an entry of the history too, so it is seen later who checked and what was found.</p>

${g.part(null, 'What the history cannot prove')}
<ul>
    <li><strong>Whoever controls the server</strong> could write the whole history anew, with check values that fit. No software on the same server prevents that. What helps is the number and the check value of the last entry, kept where this person cannot change them. Every ${g.w('Export CSV')} and every ${g.w('Print')} of the report has both.</li>
    <li><strong>Changes past the app</strong> are not recorded, such as a command on the database file.</li>
</ul>
<p>To compare, choose the time of the noted entry in the report and click ${g.w('Export CSV')}. The column ${g.file('Entry')} has the numbers, the column ${g.file('Hash')} the check values. Another check value, or no entry with this number, means that the history was changed, unless a backup was restored since then or the entry was deleted at the end of the keep time.</p>

${g.part(null, 'How long entries are kept')}
<p>Entries are kept forever, unless an Admin chooses a number of years under ${g.path('Settings', 'Modules', 'Audit History')}. Then the server deletes the older ones once a day. This cannot be undone. An entry of its own says how many were deleted.</p>
<p>When a client or an account is deleted, the entries stay, but the names and values of this person are taken out of them.</p>
<p>While the module is off, nothing is recorded. The entries already there stay, and switching the module off and on is recorded as well.</p>`,
    },
    csv: {
        title: 'CSV Import & Export',
        body: (g) => html`
<p>A CSV file is a table that every spreadsheet can open. With it, many items can be added at once, and all items can be saved as a list.</p>

${g.part(null, 'Exporting')}
<p>Admins, Managers and Viewers open ${g.w('Reports')} and click ${g.w('Export inventory (CSV)')}. The file holds all items. Some reports have ${g.w('Export CSV')} instead, which saves the list of the report. The checkouts of one client can be saved in the window of the client, by Staff too.</p>
<p>The headings in the files are always English. Only the columns of the ${g.see('additional-number')} and of the contracts can have a name that an Admin chose. While there are ${g.see('conditions', 'conditions')}, ${g.w('Serial numbers')} and ${g.w('Lost Items')} have the condition of each piece in the last column. <code>CheckPlace</code> in the file of ${g.w('Checked Out')} is the check place of what is in check. While there are ${g.see('contracts', 'contracts')}, this file and that of a client name the one of each checkout in the last column. It is called ${g.file('Contract')}, or has the name that an Admin gave the module. In the file of ${g.w('Software')}, ${g.file('Used')} is the number of all devices an entry is on. It is the same in each row of the entry, so do not add it up. Commas stand between the columns. In the lists of the reports and of a client it is semicolons if the app is shown in German.</p>
${g.note(html`A cell that starts with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code> gets an apostrophe in front, so that no spreadsheet takes it for a formula. The import removes it again.`)}

${g.part(null, 'Importing')}
<p>Admins and Managers can import items. Each row becomes a new item. An item that is there already is not changed: importing a file twice adds everything twice.</p>
${g.steps([
    html`Prepare a file with these headings in the first row. Commas or semicolons can stand between the columns.${g.code('Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers')}`,
    html`Open ${g.w('Inventory')} and click ${g.w('Import')}.`,
    html`Choose the file under ${g.w('CSV File')}.`,
    html`If items without a SKU should get one, tick ${g.w('Give a number to entries without one')}. The field is there only with ${g.see('number-templates', 'number templates')} for items. An item gets a number only if its category has a template.`,
    html`Click ${g.w('Import')}. A message shows how many items were added, and the first five rows that failed with the reason.`,
])}
${g.table(['Column', 'Required', 'What goes in'], [
    [g.file('Type'), 'Yes', html`${g.file('Reusable')} or ${g.file('Consumable')}. The German words ${g.file('Mehrweg')} and ${g.file('Verbrauch')} work too. Kits cannot be imported.`],
    [g.file('Name'), 'Yes', 'The name of the item'],
    [g.file('Quantity'), 'Yes', 'A whole number, 0 or higher'],
    [g.file('MinimumQuantity'), 'No', 'A whole number; 0 if empty'],
    [g.file('SKU'), 'No', 'The number or barcode of the item'],
    [g.file('Location'), 'No', 'Required if the category of the item needs a location'],
    [g.file('Category'), 'No', 'A category that does not exist yet is created'],
    [g.file('ExpiryDate'), 'No', html`Year, month, day, for example <code>2027-06-01</code>`],
    [g.file('Description'), 'No', 'Any text'],
    [g.file('ScanWarning'), 'No', html`Is shown when the item is scanned, see ${g.see('barcode-scanning')}`],
    [g.file('Tags'), 'No', html`Several with <code>;</code> or <code>,</code> between them. New ones are created`],
    [g.file('SerialNumbers'), 'No', html`Only for reusable items, with <code>;</code> between them, for example <code>FXC100; FXC101</code>. Not more than the quantity`],
])}
<p>A file can have up to 2 MB, 5,000 rows, 15,000 tags and 15,000 serial numbers. Split a longer list into several files.</p>

${g.part(null, 'If something does not fit')}
<ul>
    <li><strong>Other headings:</strong> the German words ${g.file('Art')}, ${g.file('Name')}, ${g.file('Menge')}, ${g.file('Mindestmenge')}, ${g.file('SKU')}, ${g.file('Lagerort')}, ${g.file('Kategorie')}, ${g.file('Ablaufdatum')}, ${g.file('Beschreibung')}, ${g.file('Scan-Hinweis')}, ${g.file('Schlagwörter')} and ${g.file('Seriennummern')} work too. The message after the import names the columns that were not used.</li>
    <li><strong>Another order:</strong> the columns can stand in any order if the headings for type, name and quantity are there.</li>
    <li><strong>A comma or semicolon in a text:</strong> put the text in double quotes if the same character stands between the columns. A quotation mark inside such a text is written twice: <code>""</code>.</li>
    <li><strong>A missing quotation mark:</strong> the whole file is refused, and the message names the row. Nothing was imported.</li>
    <li><strong>Long numbers:</strong> a spreadsheet can turn them into something like <code>4.04E+12</code>. Format the column as text before typing the numbers.</li>
    <li><strong>Letters such as ł or ж:</strong> in Excel, save the file as <code>CSV UTF-8</code>.</li>
    <li><strong>Pieces with a shelf of their own:</strong> the file does not hold these shelves. After an import every piece is where its item is.</li>
</ul>`,
    },
};
