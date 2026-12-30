// The user guide in English, chapter "Scanning and labels" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const scan: ChapterText<'scan'> = {
    title: 'Scanning and labels',
    'barcode-scanning': {
        title: 'Scanning codes',
        body: (g) => html`
<p>Scan a code to open the item it belongs to. This works with a barcode scanner and with the camera of a phone, tablet or computer. The app reads barcodes and QR codes.</p>

${g.part(null, 'With a barcode scanner')}
${g.steps([
    'Scan the code, on any page. No field has to be clicked first.',
    html`The item opens. Lend it, return it or use it up there, see ${g.see('checkout')} and ${g.see('consumables')}.`,
    'Scan the next item. Scanning alone books nothing.',
])}
<p>The scanner has to send Enter after each code; most scanners do. If a scan does not open an item:</p>
<ul>
    <li>If several items match, a list appears. Click the right one.</li>
    <li>${g.w('No item found: {0}', '…')} means that no item has this code. The message stays until the next scan.</li>
    <li>${g.w('Not taken. Scan it again.')} or ${g.w('Several matches. Scan it again.')} means that nothing was opened. Scan the code once more.</li>
</ul>
<p>The ${g.see('location-labels', 'labels of shelves and boxes')} and the ${g.see('pick-client', 'customer numbers of clients')} are scanned in the same way. A client scanned while an item is open is kept for the next items too. To book many items at once, Admins, Managers and Staff use ${g.see('scan-several')}. The scan window can also start with a choice of tasks, see ${g.see('scan-tasks')}.</p>

${g.part(null, 'With the camera')}
${g.steps([
    html`Click ${g.w('Open Camera')} in the field at the top. On a phone, tap ${g.w('Scan')} at the bottom. The scan window opens.`,
    html`Click ${g.w('Start Camera')} and hold the code in front of the camera.`,
    html`Book the item on its card. Then click ${g.w('Scan Another Item')}.`,
])}
${g.note(html`The live picture of the camera needs an address with <code>https://</code>, see ${g.see('custom-https')}. Without it, the button takes a photo of the code instead.`)}

${g.part(null, 'Without a code')}
<p>Type at least two characters into the field ${g.w('Search or scan')} at the top. The first matching items and clients appear below it. Open one with a click, or with the arrow keys and Enter. ${g.w('Show all hits')} leads to the whole list. On the ${g.w('Inventory')} page the field searches the list itself.</p>
${g.picture('desk', 'The word "cable" typed into the field at the top, with the matching items below it')}
<p>The scan window can also search by name: choose ${g.w('Name')} above its field, instead of ${g.w('SKU / Barcode')}.</p>

${g.part(null, 'Adding an unknown item')}
<p>Admins and Managers can add an item right after the scan:</p>
${g.steps([
    html`Click ${g.w('Add Item')} below the message.`,
    'Enter the name, the type and the quantity, and a location if needed. The scanned code is filled in already.',
    html`Click ${g.w('Add & Continue')}. The new item opens at once.`,
])}
<p>If a search in the scan window finds only other items, click ${g.w('Add New Item Instead')} below them.</p>

${g.part(null, 'Giving an item its code')}
${g.steps([
    html`Open the item and click ${g.w('Edit')}.`,
    html`Choose ${g.w('Details')} and click into the field ${g.w('SKU / Barcode')}.`,
    html`Scan the code with a barcode scanner, or type it. Then click ${g.w('Save')}.`,
])}
<p>For a new item, the camera button beside the field reads the code too.</p>

${g.part(null, 'A warning with every scan')}
<p>The field ${g.w('Scan Warning')} holds a short warning, for example "Requires PPE". It is shown whenever the item is scanned or opened. The field is under ${g.w('Details')} when an item is edited, and under ${g.w('More details')} when it is added.</p>`,
    },
    'location-labels': {
        title: 'Labels on shelves and boxes',
        body: (g) => html`
<p>The label of a location shows what is there. With two scans, an item or a whole box is moved there. Admins, Managers and Staff can move things; Viewers only look. Looking and moving also work on the ${g.see('terminal', g.w('Terminal'))}.</p>

${g.part(null, 'Printing the label')}
<p>Admins and Managers print it in the settings:</p>
${g.steps([
    html`Go to ${g.path('Settings', 'Locations')}.`,
    'Click the printer icon in the row of the location.',
    html`Choose what to print on and click ${g.w('Print')}, see ${g.see('labels')}.`,
])}
<p>The label has a code like <code>LOC00012</code>. It stays valid when the location is renamed. The printer icon is there while the modules ${g.w('Reports')} and ${g.w('Labels')} are on.</p>

${g.part(null, 'Seeing what is there')}
<p>Scan the label. The app lists the items that have their place there, and the boxes that stand there. A click opens an item or a box.</p>

${g.part(null, 'Moving an item')}
${g.steps([
    'Scan the item.',
    'Scan the label of the new place.',
    html`Click ${g.w('Move to {0}', '…')} to finish.`,
])}
<p>This changes only the usual place. What is checked out stays checked out. If the ${g.see('serial-numbers', 'serial number')} of a piece was scanned, only this piece moves.</p>

${g.part(null, 'Moving a box with everything in it')}
${g.steps([
    'Scan the label of the box.',
    'Scan the label of the shelf.',
    html`Check the question. It names the box, the shelf and the number of items. Then click ${g.w('Move to {0}', '…')} to finish.`,
])}
<p>In ${g.w('Scan several')} a label only says where the items go. So move a box on its own.</p>

${g.part(null, 'Special cases')}
<ul>
    <li>The label of a ${g.see('check-places', 'check place')} shows what waits there. After an item, it offers to put the item into check.</li>
    <li>${g.w('This location no longer exists.')} means that the location was deleted or merged with another one. Remove the label or print a new one.</li>
</ul>`,
    },
    labels: {
        title: 'Printing labels',
        body: (g) => html`
<p>Labels with a barcode or a QR code make items, locations and single pieces ready to scan. Admins, Managers and Viewers can print them.</p>
${g.steps([
    html`Go to ${g.path('Reports', 'Barcode Sheet')}.`,
    html`Choose ${g.w('Items')}, ${g.w('Locations')}, ${g.w('Serial numbers')} or ${g.w('Seals')} at the top.`,
    'Click the cards of the labels to print. They stay selected during the next search. With no card selected, everything the search shows is printed.',
    html`Choose under ${g.w('Print as')} what the labels are printed on, and under ${g.w('Code')} the kind of code.`,
    html`Click ${g.w('Print')}. Print at 100 % scale, or the size is wrong.`,
])}
${g.picture('labels', 'The barcode sheet with labels of 60 × 30 mm, two of them selected')}
<p>Only items with a SKU are listed. ${g.w('Serial numbers')} is there as soon as a piece has a ${g.see('serial-numbers', 'serial number')}, and ${g.w('Seals')} while the module ${g.see('seals', g.w('Seals'))} is on. The choices are remembered on this device.</p>

${g.part(null, 'Paper or label printer')}
<ul>
    <li>${g.w('List on A4')}: four labels in a row, without a size to set.</li>
    <li>${g.w('Labels on A4')}: as many labels of the chosen size as fit on a page, with thin lines for cutting.</li>
    <li>${g.w('Label printer')}: one label per page, in exactly the chosen size.</li>
</ul>
<p>For a label printer, also choose the ${g.w('Printer resolution')}. It is on the type plate or in the manual. In the print window, choose the size of the label as the paper size. If it is missing, add it in the printer settings of the computer first. For several copies of the same label, set the number of copies in the print window too.</p>

${g.part(null, 'Barcode or QR code')}
<p>Cameras read both; not every scanner reads QR codes. A QR code fits on much smaller labels and can hold letters such as <code>ü</code>. A barcode needs width: a SKU of 17 letters and digits needs about 61 mm. If a code does not fit, the page says so and prints it only as text.</p>

${g.part(null, 'Saving label sizes')}
<p>Admins and Managers can save up to 30 sizes for everyone, each side from 15 to 200 mm:</p>
${g.steps([
    html`Choose ${g.w('Labels on A4')} or ${g.w('Label printer')} and click ${g.w('Edit label sizes')}.`,
    html`Click ${g.w('Add size')} and enter a name, the width and the height.`,
    html`Choose under ${g.w('Which labels use which size')} the size for each category and for the labels of locations.`,
    html`Click ${g.w('Save')}.`,
])}
<p>From then on, everyone can choose the size under ${g.w('Label size')}, or enter another one with ${g.w('Own size')}. Buttons show how many labels belong to each size. A click selects them all.</p>

${g.part(null, 'If no labels are needed')}
<p>An Admin can switch off the module ${g.w('Labels')} under ${g.path('Settings', 'Modules')}. The ${g.w('Barcode Sheet')} and the printer icons then disappear. Printed labels can still be scanned.</p>`,
    },
};
