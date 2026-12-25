// The user guide in English, chapter "Reports and CSV" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const reports: ChapterText<'reports'> = {
    title: 'Reports and CSV',
    reports: {
        title: 'Reports',
        body: (g) => html`
<p>Click ${g.w('Reports')} in the top navigation bar. Use the menu on the left to switch between report types. All reports support printing via the ${g.w('Print')} button. In the Checked Out, Lost Items and Jobs reports, ${g.w('Export CSV')} (top right) downloads the filtered list. Only the search box on Lost Items does not change the file. In every other report the button is called ${g.w('Export inventory (CSV)')} and downloads all items.</p>
<p>${g.w('Print')} and <kbd>Ctrl</kbd>+<kbd>P</kbd> both print only the report, with all its rows and columns. If a filter is active, a line under the title names it, for example "7 of 34 items - Location: Container 07". The Activity Log prints its date range, or "Latest 500 entries" if none is set.</p>
<p>Reports are on by default. An Admin can switch them off under ${g.path('Settings', 'Modules', 'Reports')}. The Reports page then disappears with everything on it, including the inventory export, the barcode label sheet, the list of kits waiting to be reconciled, the lost and written-off items and the Activity Log, and so do the links to it on the dashboard and in the settings. The window of a client keeps its list and its export. Nothing is deleted, and activity is still logged: until Reports is on again, the app shows only the ten latest entries, on the dashboard.</p>
${g.table(['Tab', 'Shows'], [
    [g.w('Stock Levels'), html`All items with quantities, availability, and expiry, and below the available number what is ${g.see('check-places', 'in check')}. Filterable by type and low-stock flag.`],
    [g.w('Checked Out'), html`Who has what, for how long. Under ${g.w('Show')} you can switch to what was returned, lost or written off, or to everything. These lists start with the last 30 days. The days apply to the end of a checkout, so in ${g.w('Everything')} an item that is still out is always listed. Pieces at a ${g.see('check-places', 'check place')} are listed with the state ${g.w('In check')} and are never overdue. Also filter by client, and by a part of the item, SKU, serial number, location, person or job number. For a single piece with a shelf of its own, this list and Lost Items show that shelf as the location.`],
    [g.w('Lost Items'), html`Items marked lost, with the last person who checked them out. ${g.w('Written off')} shows what was written off, by whom and when, for a period you choose. ${g.w('Export CSV')} saves the list as a file. Deleting an item also removes its records here.`],
    [g.w('Take Inventory'), 'Printable checklist for physical stock counts - SKU, location, expected quantity with what is in check, and a blank field for actual count. If single pieces have a shelf of their own, it is named below the location with how many belong there, and the filter by location finds the item there too. The filter for a shelf also lists what is in the boxes on it.'],
    [g.w('Incomplete Kits'), html`Kits that cannot be built right now, with the items that are short. Shown only when the ${g.see('kits')} module is on.`],
    [g.w('Reconciliation'), html`Checked-in kits that still need their consumables counted. Each one opens a pop-up where you record what came back, and the leftover returns to stock; Viewers see the list only. Shown only when the ${g.see('kits')} module has consumable reconciliation switched on.`],
    [g.w('Expiry'), 'Expired items and items expiring within 90 days, grouped and color-coded by urgency.'],
    [html`${g.w('Valuation')}, ${g.w('Forecast')}, ${g.w('Maintenance Due')}, ${g.w('Jobs')}`, html`Shown only while their module is on: ${g.see('cost-valuation')}, ${g.see('forecasting')}, ${g.see('maintenance')}, ${g.see('job-numbers')}.`],
    [g.w('Barcode Sheet'), html`Barcodes or QR codes for all items that have a SKU, for all locations or for all pieces with a serial number, printed as a list, as labels on A4 or on a label printer. Shown only while the module Labels is on. See ${g.see('labels')}.`],
    [g.w('Activity Log'), 'Full audit trail. Filter by date range and action type. Timestamps shown as date.'],
])}`,
    },
    csv: {
        title: 'CSV Import & Export',
        body: (g) => html`
${g.part(null, 'Exporting')}
<p>Go to ${g.w('Reports')} and click ${g.w('Export inventory (CSV)')} (top right). A dated file is downloaded containing all items with all fields. The Checked Out, Lost Items and Jobs reports and the window of a client have the button ${g.w('Export CSV')} instead, which saves their own list. In these lists the columns are separated by semicolons if the app runs in German, as Excel expects it there, otherwise by commas. Their last column ${g.file('SerialNumber')} is filled for a single piece with a serial number. Staff cannot open Reports, but can export the list in the window of a client.</p>
<p>A cell that starts with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code>, with the full-width form of one of these (<code>＝</code>, <code>＋</code>, <code>－</code>, <code>＠</code>), or with a tab, a carriage return or a line feed gets a leading apostrophe in every exported file, so that a spreadsheet shows it as text. Whole numbers such as <code>-5</code> or <code>+49301234</code> stay as they are. The import takes one such apostrophe off again. So that every name comes back as it was, ${g.w('Export inventory (CSV)')} also adds one to a cell that already starts with apostrophes followed by such a sign.</p>

${g.part(null, 'Importing')}
<p>Requires Admin or Manager role. The Import button is not shown to Staff and Viewers. A file can have up to 2 MB, 5,000 rows, 15,000 tags and 15,000 serial numbers (those of all rows counted together); split a longer list into several files.</p>
${g.steps([
    html`Go to ${g.w('Inventory')} and click ${g.w('Import')}`,
    html`Prepare a CSV file with commas or semicolons between the columns (spreadsheets with German settings write semicolons). The first row must be the header, and it decides which of the two separates the columns in the whole file. Files in UTF-8 are read, and also those Excel saves as plain <strong>CSV</strong> on a Western European system. For letters of other languages, such as <code>ł</code> or <code>ж</code>, choose the file type <strong>CSV UTF-8</strong> in Excel:
${g.code('Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers')}`,
])}
${g.table(['Column', 'Required', 'Notes'], [
    ['Type', 'Yes', html`${g.file('Reusable')} or ${g.file('Consumable')}, or in German ${g.file('Mehrweg')} or ${g.file('Verbrauch')} (case-insensitive). Kits cannot be imported from CSV; build them in the app instead.`],
    ['Name', 'Yes', 'Item name'],
    ['Quantity', 'Yes', 'Whole number, 0 or higher. If the row ends before this column, the quantity is 0'],
    ['MinimumQuantity', 'No', 'Defaults to 0'],
    ['SKU', 'No', 'Leave blank to skip'],
    ['Location', 'No', 'Free text. A row without one fails if its category needs a location'],
    ['Category', 'No', "Category name - created automatically if it doesn't exist and the row is imported"],
    ['ExpiryDate', 'No', html`Format: <code>YYYY-MM-DD</code> (e.g. <code>2027-06-01</code>)`],
    ['Description', 'No', 'Free text'],
    ['ScanWarning', 'No', 'Free text'],
    ['Tags', 'No', html`One or more tag names separated by <code>;</code> or <code>,</code> - in double-quotes if the same character separates the columns; created automatically if they don't exist`],
    ['SerialNumbers', 'No', html`The ${g.see('serial-numbers', 'serial numbers')} of the pieces of a reusable item, separated by <code>;</code>, for example <code>FXC100; FXC101</code> - in double-quotes if semicolons separate the columns. A comma belongs to the number. There can be fewer numbers than pieces, but not more; a number that is there twice or is the SKU of the item is refused too. The app does not ask whether a number is an EAN or UPC`],
])}
<p>As the 12th column the serial numbers are read only under this name. A column of your own there is left out, as every column behind it, and the message after the import names it.</p>
<p>The exported file has the serial numbers too, but not the ${g.see('serial-numbers', 'shelves of single pieces')}: after an import every piece is where its item is. Spreadsheets may turn a long number into something like <code>4.04E+12</code>, and saved that way it is lost. Format the column as text before you enter such numbers, and import an exported file without saving it in a spreadsheet first.</p>
<p>The German names ${g.file('Art')}, ${g.file('Name')}, ${g.file('Menge')}, ${g.file('Mindestmenge')}, ${g.file('SKU')}, ${g.file('Lagerort')}, ${g.file('Kategorie')}, ${g.file('Ablaufdatum')}, ${g.file('Beschreibung')}, ${g.file('Scan-Hinweis')}, ${g.file('Schlagwörter')} and ${g.file('Seriennummern')} work too, and the message after the import names the columns that were not used. In another order than above, the header has to name the three required columns; a column that was read by its place although it has a different name is in the message too.</p>
<p>After upload, a summary shows how many rows were imported and any rows that failed (the first five with row number and reason). If the window or the page shows an error instead, nothing was imported, unless it says that the answer was lost.</p>
${g.note(html`Wrap field values in double-quotes if they contain line breaks or the character that separates the columns. Use <code>""</code> to escape a literal quote within a quoted field. If a quotation mark is missing or in the wrong place, the whole file is refused and the message names the row, because the rows after it could no longer be told apart. A mark inside an unquoted value, as in <code>Monitor 27"</code>, is fine.`)}`,
    },
};
