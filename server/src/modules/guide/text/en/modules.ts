// The user guide in English, chapter "Modules and lookups" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const modules: ChapterText<'modules'> = {
    title: 'Modules and lookups',
    modules: {
        title: 'About Modules',
        body: (g) => html`
<p>Modules are optional add-ons. Each one is off by default and stays completely out of the way until an Admin turns it on, so you only see the extra features your team actually needs. The three exceptions are ${g.see('product-lookup-off', g.w('Online Product Lookup'))}, ${g.see('reports')} and ${g.see('labels', g.w('Labels'))}, which are on until an Admin turns them off.</p>

${g.part(null, 'Turning a module on or off')}
${g.steps([
    html`Go to ${g.path('Settings', 'Modules')} (Admin only)`,
    html`Find the module and flip its switch to ${g.w('Enabled')} or ${g.w('Disabled')}`,
    html`When a module is on, click ${g.w('Configure')} to manage its settings and data. Where these have a tab of their own, as with ${g.see('number-templates')}, the screen has a link to it. Modules with nothing to set up have no such button`,
])}
<p>The available modules are ${g.w('Safety Data Sheets')}, ${g.w('Cost & Valuation')}, ${g.w('Consumption Forecasting')}, ${g.w('Webhooks & Integrations')}, ${g.w('Public API')}, ${g.w('Kits & Bundles')}, ${g.w('Job Numbers')}, ${g.w('Number Templates')}, ${g.w('Maintenance')}, ${g.w('Email Delivery')}, ${g.w('Online Product Lookup')}, ${g.w('Reports')}, and ${g.w('Labels')}.</p>
${g.note('Turning a module off hides its buttons and screens but does not delete anything it has stored. Turn it back on and your data is still there.')}`,
    },
    'product-lookup': {
        title: 'Product Lookup & Metadata',
        body: (g) => html`
<p>Instead of typing product details by hand, ItemLogistics can look up a barcode against free public product databases and fill the information in for you.</p>

${g.part(null, 'Sources')}
${g.table(['Source', 'Best for'], [
    ['Open Library', 'Books (ISBN barcodes beginning 978 / 979)'],
    ['UPC Item DB', 'General retail products'],
    ['Open Food Facts', 'Food & beverages'],
])}
<p>For each match the app stores the product <strong>name, image, brand, category, size, and weight</strong> where the source provides them.</p>

${g.part(null, 'Looking up a product')}
${g.steps([
    html`On the ${g.w('Add Item')} or ${g.w('Edit Item')} form, type or scan a barcode into the ${g.w('SKU / Barcode')} field`,
    html`Click the <strong>magnifying glass</strong> button in the SKU field (or ${g.w('Lookup Product')} on the Add form)`,
    html`A results list shows every match with its image and details. Click ${g.w('Use This')} on the one you want`,
    'The product name is filled in and the metadata is linked to the item when you save',
])}
<p>Once linked, the item's detail screen shows the product image alongside its stats, and a ${g.w('Product Details')} button reveals the brand, category, and full description.</p>
${g.note('Lookups are cached, so the same barcode is only fetched from the internet once. Use the Metadata library below to force a fresh copy.')}

${g.part(null, 'The metadata library')}
<p>Click the ${g.w('Metadata')} button at the top of the Inventory page (Admin or Manager) to open the metadata library - a table of every product record cached from lookups. Each row shows the image, barcode, source, name, brand, category, size, weight, how many items are linked to it, and when it was last fetched.</p>
<p>The two buttons on the left of each row let you:</p>
<ul>
    <li><strong>Refresh</strong> (circular arrow) - re-fetch that product from its source and update the stored copy. Existing item links are preserved.</li>
    <li>${g.w('Delete')} (trash) - remove the cached record. Click once to arm the button, then click ${g.w('Confirm')} to proceed. Deleting <em>unlinks</em> the product from every item that was using it, then removes it from storage.</li>
</ul>

${g.part('product-lookup-off', 'Turning online lookup off')}
<p>Product lookup is on by default. An Admin can switch it off under ${g.path('Settings', 'Modules', 'Online Product Lookup')}. The lookup buttons, the Metadata button, product pictures, and ${g.w('Product Details')} then disappear, the server no longer contacts the three databases, and browsers no longer load their pictures. To stop only some of the databases, click ${g.w('Configure')} there and switch them off one by one; the buttons then stay.</p>
<p>Nothing is deleted, and names already copied into items stay. Switch it back on and the pictures and links are back. ${g.see('safety-data-sheets')} has its own switch.</p>
<p>${g.w('Clear saved lookups')} on the same screen deletes the answers the server keeps for a while ("not found" for a day, safety data for 30 days), so the next lookup asks the databases again. The screen of Safety Data Sheets has the same button; each clears the answers of both.</p>`,
    },
    'safety-data-sheets': {
        title: 'Safety Data Sheets',
        body: (g) => html`
<p>If your team stores or uses chemicals, the optional <strong>Safety Data Sheets (SDS)</strong> module lets you keep hazard information on file for an item. It looks up safety data by chemical name from <strong>PubChem</strong>, a free public database run by the US National Institutes of Health. No account or API key is needed.</p>

${g.part(null, 'Turning the module on')}
<p>An Admin enables it once: go to ${g.path('Settings', 'Modules', 'Safety Data Sheets')} and flip the switch to ${g.w('Enabled')}. While it is off, none of the SDS buttons appear anywhere in the app.</p>

${g.part(null, 'Attaching safety data to an item')}
<p>You can do this while <strong>adding</strong> an item or later by <strong>editing</strong> it (Admin or Manager). The Add Item screen has a ${g.w('Safety Data Sheet')} section, the Edit screen a ${g.w('Safety')} tab.</p>
${g.steps([
    html`On the ${g.w('Add Item')} or ${g.w('Edit')} screen, go there and enter the chemical name (for example "sodium hypochlorite" rather than "bleach")`,
    html`Click ${g.w('Look up SDS')}`,
    'If a match is found, the safety details are attached to the item (right away when editing, or as soon as you save a new item)',
])}
<p>For each match the app stores the <strong>signal word</strong> (Danger or Warning), <strong>hazard pictograms</strong>, <strong>hazard statements</strong>, <strong>precaution statements</strong>, the ${g.w('CAS number')}, and a link to the full PubChem page.</p>
${g.note('PubChem lists chemicals, not brand-name products. If you search a product or common name that has no exact match, the app shows a short list of close chemical names you can click to try instead.')}

${g.part(null, 'Viewing safety info')}
<p>Once an item has safety data attached, the standard hazard pictograms (the red diamond symbols) appear next to its name in the inventory list and on the scan screen. The item's detail panel and the scan card also show a ${g.w('Safety')} section with the signal word and pictograms, plus a ${g.w('View SDS Info')} button (visible to everyone, including Viewers) that opens the full hazard summary and a link to the PubChem record.</p>

${g.part(null, 'The metadata table')}
<p>To see everything on file, go to ${g.path('Settings', 'Modules', 'Safety Data Sheets')} and click ${g.w('Configure')}. The table lists each item that has safety data, along with its chemical name, CAS number, signal word, and hazards. Click the <strong>trash</strong> button on a row to remove that item's safety data. The switch <strong>PubChem</strong> on the same screen stops new lookups; the data on file stays.</p>`,
    },
};
