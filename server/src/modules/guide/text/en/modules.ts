// The user guide in English, chapter "Modules and lookups" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const modules: ChapterText<'modules'> = {
    title: 'Modules and lookups',
    modules: {
        title: 'About Modules',
        body: (g) => html`
<p>Modules are parts of the app that can be switched on and off. What a team does not need stays out of its way. Only Admins can switch them.</p>
${g.steps([
    html`Open ${g.path('Settings', 'Modules')}.`,
    'Click the switch of the module. It works at once.',
    html`Some modules have settings of their own. Click ${g.w('Configure')} (the gear) beside the switch. The button is there while the module is on.`,
])}
${g.note('Switching a module off hides its buttons and pages. Nothing it has stored is deleted, and everything is back when it is switched on again.')}
${g.table(['Module', 'What it is for', 'On at first'], [
    [g.see('safety-data-sheets', g.w('Safety Data Sheets')), 'Hazard information for chemicals', g.no],
    [g.see('cost-valuation', g.w('Cost & Valuation')), 'Prices of the items and the value of the whole stock', g.no],
    [g.see('forecasting', g.w('Consumption Forecasting')), 'When consumables will run out', g.no],
    [g.see('webhooks', g.w('Webhooks & Integrations')), 'Messages to other systems when something happens', g.no],
    [g.see('public-api', g.w('Public API')), 'Other systems read the stock and book usage', g.no],
    [g.see('kits', g.w('Kits & Bundles')), 'Several items handed out together', g.no],
    [g.see('installed-parts', g.w('Installed Parts')), 'Memory, disks and other parts inside machines', g.no],
    [g.see('seals', g.w('Seals')), 'Numbered seals on cases and servers, and the question at the return whether they are intact', g.no],
    [g.see('scan-tasks', g.w('Scan Views')), 'A view for each task while scanning, such as checking out and in, or parts in a device', g.no],
    [g.see('prepared-orders', g.w('Prepared Orders')), 'Items set aside for a client before they are handed over', g.no],
    [g.see('contracts', g.w('Contracts')), 'What is agreed with clients, such as maintenance or software updates', g.no],
    [g.see('software', g.w('Software')), 'Which software and licences are on which device, with their end, seats and keys', g.no],
    [g.see('job-numbers', g.w('Job Numbers')), 'For which job something was lent or used', g.no],
    [g.see('number-templates', g.w('Number Templates')), 'Numbers for clients and items that count up by themselves', g.no],
    [g.see('additional-number', g.w('Additional Number')), 'One more number for a piece with a serial number, such as that of the bookkeeping', g.no],
    [g.see('maintenance', g.w('Maintenance')), 'When an item is due for service, and what is out for service', g.no],
    [g.see('password-reset', g.w('Email Delivery')), 'Emails to reset a password, and emails about the stock', g.no],
    [g.see('product-lookup', g.w('Online Product Lookup')), 'Names and pictures of products from the internet', g.yes],
    [g.see('reports', g.w('Reports')), 'Lists to filter, print and save', g.yes],
    [g.see('labels', g.w('Labels')), 'Labels with a barcode or QR code. Needs the reports', g.yes],
    [g.see('search', g.w('Full-text search')), 'Finds more: several words in any order, and despite typing errors', g.yes],
    [g.see('audit-history', g.w('Audit History')), 'Who changed what and when, with the old and the new value', g.yes],
])}`,
    },
    'product-lookup': {
        title: 'Product Lookup & Metadata',
        body: (g) => html`
<p>The app can look up the barcode of a product on the internet. That saves typing the name, and it can show a picture of the product. Admins and Managers can look products up. The server needs internet access for it.</p>
${g.table(['Source', 'What it knows'], [
    ['Open Library', 'Books, by the ISBN on the back'],
    ['UPC Item DB', 'Products from shops'],
    ['Open Food Facts', 'Food and drinks'],
])}

${g.part(null, 'Adding a new item')}
${g.steps([
    html`Open ${g.w('Inventory')} and click ${g.w('Add Item')}.`,
    html`Scan the barcode into ${g.w('SKU / Barcode')}, or type it.`,
    html`Click ${g.w('Lookup Product')}. A window shows what was found.`,
    html`Click ${g.w('Use This')} beside the right product. Its name is filled in, and ${g.w('Product matched')} appears.`,
    'Fill in the rest and save.',
])}
<p>The new item gets the picture and the details of the product as well. The quick form in the scan window takes them over too if the name is still empty.</p>

${g.part(null, 'Adding a picture and details to an item')}
${g.steps([
    html`Open the item and click ${g.w('Edit')} (the pencil).`,
    html`On the tab ${g.w('Details')}, click the magnifying glass beside ${g.w('SKU / Barcode')}.`,
    html`Click ${g.w('Use This')} beside the right product. ${g.w('Product matched')} appears. The name of the item is replaced by the name of the product, and can be changed again.`,
    html`Click ${g.w('Save')}.`,
])}
<p>The window of the item then shows the picture. ${g.w('Product Details')} shows the brand, category and description. The picture is there only if the product has one, the details as soon as one of the three is known.</p>

${g.part(null, 'Managing the stored products')}
<p>The app keeps every product it has found. The same barcode is then answered without the internet. Admins and Managers see the stored products on the page ${g.w('Inventory')} under ${g.w('Metadata')}.</p>
<ul>
    <li>${g.w('Refresh from source')} (the round arrow) asks the internet again.</li>
    <li>${g.w('Delete')} (the bin) needs a second click on ${g.w('Confirm')}. The product then disappears from all items that use it. The items themselves stay.</li>
</ul>

${g.part('product-lookup-off', 'Turning online lookup off')}
<p>Whoever looks up a product sends its barcode to the sources above. An Admin can stop this under ${g.path('Settings', 'Modules', 'Online Product Lookup')}:</p>
<ul>
    <li><strong>All sources:</strong> switch the module off. The buttons for looking up, the product pictures and the product details disappear. Nothing is deleted.</li>
    <li><strong>Only some sources:</strong> click ${g.w('Configure')} (the gear), switch off the source and click ${g.w('Save')}. The buttons stay.</li>
</ul>
<p>The lookup of ${g.see('safety-data-sheets', 'safety data')} has a switch of its own.</p>
<p>If a source does not know a barcode, the app does not ask it again for a day. ${g.w('Clear saved lookups')} on the same page makes it ask again at once. This also clears the saved answers about safety data. Stored products and safety data of the items stay.</p>`,
    },
    'safety-data-sheets': {
        title: 'Safety Data Sheets',
        body: (g) => html`
<p>For chemicals, the app can show hazard symbols and safety information at the item. The data comes from PubChem, a free database of the National Institutes of Health in the USA. The server needs internet access for it. Admins and Managers add the data, and everybody can read it.</p>

${g.part(null, 'Adding safety data')}
${g.steps([
    html`Open the item, click ${g.w('Edit')} (the pencil) and choose the tab ${g.w('Safety')}. For a new item, the field is under ${g.w('More details')}.`,
    html`Enter the name of the chemical, for example "sodium hypochlorite" and not "bleach". PubChem does not know brand names. English names find the most.`,
    html`Click ${g.w('Look up SDS')}.`,
    'If nothing fits exactly, the app offers similar names. Click the right one.',
])}
<p>In the window for editing the data is saved at once and replaces the earlier data. If nothing is found, the earlier data stays. For a new item it is saved with the item.</p>

${g.part(null, 'Reading safety data')}
<p>The hazard symbols stand beside the name in the inventory and in the scan window. In the window of the item they are above the stock and on the tab ${g.w('Safety')}. ${g.w('View SDS Info')} there shows everything: hazards, precautions, the ${g.w('CAS number')} and a link to PubChem.</p>
${g.warn('The app shows what PubChem has stored for the chemical. This does not replace the safety data sheet of the manufacturer.')}

${g.part(null, 'Managing all safety data')}
<p>Admins open ${g.path('Settings', 'Modules', 'Safety Data Sheets')} and click ${g.w('Configure')} (the gear). The table there shows all items with safety data. ${g.w('Delete')} (the bin) removes the data from an item.</p>
<p>To stop new lookups, switch off PubChem on the same page and click ${g.w('Save')}. The stored data stays.</p>`,
    },
};
