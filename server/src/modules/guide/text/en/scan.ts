// The user guide in English, chapter "Scanning and labels" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const scan: ChapterText<'scan'> = {
    title: 'Scanning and labels',
    'barcode-scanning': {
        title: 'Barcode Scanning',
        body: (g) => html`
<p>Any device with a camera can scan barcodes to quickly look up and action items - no app install required. Access the web UI from any device on the same network. Phones and tablets open the camera only on an <code>https://</code> address; see ${g.see('custom-https')}.</p>

${g.part(null, 'Quick scan from anywhere')}
<p>Type into the field ${g.w('Search or scan')} at the top of any page to see the first matching items and clients, or scan with a barcode scanner without clicking into the field first. The item, client or location of the code opens in the scanner screen. The <strong>camera button</strong> in the field, or ${g.w('Scan')} at the bottom of a phone, opens the scanner screen for the camera. At its top there are two search modes:</p>
<ul>
    <li>${g.w('SKU / Barcode')} - type or scan a barcode. If no exact match is found the app automatically searches by name and shows the closest results.</li>
    <li>${g.w('Name')} - type part of an item name. All matching items are shown so you can pick the right one.</li>
</ul>
<p>If multiple items match, a list appears. Click any result to load that item. Once an item is loaded you can check it out, check it in, consume, or restock it without navigating away.</p>
<p>Admins, Managers and Staff also find ${g.w('Scan several')} under the search field: scan items one after the other, with a barcode scanner or the camera, and book them together. See ${g.see('scan-several')}.</p>

${g.part(null, 'Adding an item from the scanner')}
<p>If no item is found, an ${g.w('Add Item')} button appears (Admin and Manager only). Click it to fill in a quick form right inside the scanner: name, type (Reusable or Consumable), quantity, and optional location. Click ${g.w('Add & Continue')} to create the item and load it immediately. If you scanned a barcode, the SKU is attached to the new item automatically. The label of a location never offers ${g.w('Add Item')}.</p>
<p>If you searched by name and got multiple results, an ${g.w('Add New Item Instead')} button appears at the bottom of the results list if you want to create a brand new item rather than picking an existing one.</p>

${g.part(null, 'Scanning in the inventory list')}
<p>Click the scan icon next to the SKU field on the Add Item or Edit Item forms to scan a barcode directly into that field.</p>

${g.part(null, 'Assigning SKUs')}
<p>Edit an item and scan or type a value into the ${g.w('SKU / Barcode')} field. Any barcode format supported by your device's camera works.</p>

${g.part(null, 'Scan warnings')}
<p>If an item has a ${g.w('Scan Warning')} set (e.g. "Requires PPE", "Check expiry date"), a yellow alert is shown every time the item is scanned.</p>`,
    },
    'location-labels': {
        title: 'Labels on shelves and containers',
        body: (g) => html`
<p>Print the label of a location with the printer icon in ${g.path('Settings', 'Locations')} (shown while the modules ${g.see('reports')} and Labels are on), or several at once under ${g.path('Reports', 'Barcode Sheet', 'Locations')}. It contains a code like <code>LOC00012</code>, which stays the same when you rename the location. Scan it in the scan window or on the ${g.see('terminal', g.w('Terminal'))}:</p>
<ul>
    <li><strong>The label alone</strong> shows the name of the location and the items that have their place there. Click one to open it.</li>
    <li><strong>An item first, then the label</strong> also offers to move the item there with one button. This changes only its usual place. What is checked out stays checked out.</li>
    <li><strong>The label of a box, then the label of a shelf</strong> offers to move the whole box there with one button, with everything in it. The question names both places and how many items go along. The label of the shelf then lists the box, and a click opens it. In ${g.w('Scan several')} a label only says where the items go, so scan a box that is to be moved on its own.</li>
    <li><strong>At a ${g.see('check-places', 'check place')}</strong> the label alone shows what waits there, and after an item it offers to put the item into check.</li>
</ul>
<p>Admins, Managers and Staff can move items and boxes this way. Viewers only see what is in a location. If a location was deleted or merged, its label says that the location no longer exists.</p>`,
    },
    labels: {
        title: 'Printing barcode labels',
        body: (g) => html`
${g.steps([
    html`Go to ${g.path('Reports', 'Barcode Sheet')}`,
    html`Choose ${g.w('Items')}, ${g.w('Locations')} or ${g.w('Serial numbers')} at the top. Items need a SKU, locations always have a label. ${g.w('Serial numbers')} is shown once a piece has a ${g.see('serial-numbers', 'serial number')}, and has one label for each such piece.`,
    'To print only some of them, click their cards. Ticked cards stay selected when you search for the next one. With nothing ticked, everything the search shows is printed.',
    html`Click ${g.w('Print')}`,
])}
<p>${g.w('Print as')} offers three ways:</p>
<ul>
    <li>${g.w('List on A4')} - four cards in a row, with no size to set</li>
    <li>${g.w('Labels on A4')} - as many labels of your size as fit on each page, with thin lines for cutting</li>
    <li>${g.w('Label printer')} - one label per page, in exactly the size you enter. Choose the printer's resolution (203 or 300 dpi, it is on the type plate or in the manual). In the print window choose the label size as the paper size, scale 100 %, and set the number of copies there. If the size is missing, add it in the printer's settings of the computer first.</li>
</ul>
<p>Under ${g.w('Code')} choose barcodes or QR codes. Both contain the SKU, the code of the location or the serial number, and the scanner reads either. A barcode needs width: a SKU with 17 letters and digits fits from about 61 mm. If a code does not fit, the page says so and prints it only as text. A barcode cannot hold letters such as <code>ü</code>; a QR code can. A QR code fits on much smaller labels. Print at 100 % scale, or the labels get the wrong size. Your choices are remembered on this device.</p>
<p><strong>Saved label sizes:</strong> Admins and Managers can save up to 30 label sizes with a name (${g.w('Edit label sizes')}), each side from 15 to 200 mm. They are saved for everyone: pick one under ${g.w('Label size')}, or choose ${g.w('Own size')} and enter one. The same window sets which size each category, items without a category and the labels of locations use. The buttons under the settings show how many labels belong to each size; a click selects them, so that all labels for the roll in the printer are printed together.</p>
<p><strong>No labels needed?</strong> The Barcode Sheet belongs to the module Labels, which is on by default. An Admin can switch it off under ${g.path('Settings', 'Modules', 'Labels')}. The Barcode Sheet and the printer icon in ${g.path('Settings', 'Locations')} then disappear. The saved label sizes are kept, and labels that are printed already can still be scanned.</p>`,
    },
};
