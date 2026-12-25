// The user guide in English, chapter "Numbers and costs" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const numbers: ChapterText<'numbers'> = {
    title: 'Numbers and costs',
    'job-numbers': {
        title: 'Job Numbers',
        body: (g) => html`
<p>The optional ${g.w('Job Numbers')} module lets you record which job stock went out on, so you can trace it later. An Admin turns it on under ${g.path('Settings', 'Modules', 'Job Numbers')}.</p>

${g.part(null, 'Recording a job number')}
<p>With the module on, a ${g.w('Job number')} box appears when you check out a reusable item or a kit, and when you use (consume) a consumable. It is on the item panel, the scan screen and Terminal mode. It is optional, and you can type your reference in whatever format your team uses.</p>

${g.part(null, 'Looking up the jobs for an item')}
<p>Open a consumable or reusable item and choose the ${g.w('Jobs')} tab. It lists every job number recorded against that item, with the date, who it was, what happened and how many. Click a job number, or type in the filter box, to narrow the list.</p>

${g.part(null, 'The Jobs report')}
<p>With the module on, ${g.path('Reports', 'Jobs')} totals everything by job number (Admins, Managers and Viewers). For each job it shows the consumables used, less any unused kit stock returned at reconciliation; each reusable item with how many times it was checked out and how long each checkout lasted; and anything marked lost or written off. An item still out is timed up to now. Filter by client, job number, item or SKU, and by what to show, for example only what is out now or lost. All totals then count only what is shown. A client is also found by a name that was only typed in. Used items are shown for the client who was picked when they were used. Used items without a client are shown for a client only if everything else on that job went to this client. ${g.w('Print')} and ${g.w('Export CSV')} contain what is shown. Use ${g.w('Print')} for a paper copy, or ${g.w('Export CSV')} for a spreadsheet, where durations are in minutes and times are in UTC. Deleting an item also removes its checkout records.</p>
${g.note('Only activity recorded with a job number is listed. Earlier checkouts and usage have none.')}`,
    },
    'number-templates': {
        title: 'Number Templates',
        body: (g) => html`
<p>The optional ${g.w('Number Templates')} module gives new clients and items the next number of a template, such as <code>K-0100</code>. An Admin turns it on under ${g.path('Settings', 'Modules', 'Number Templates')}. With the module off, nothing of it is shown, and the numbers already given stay.</p>

${g.part(null, 'Setting up templates')}
<p>Admins and Managers add templates under ${g.path('Settings', 'Number Templates')}. Admins also get there with ${g.w('Configure')} on the module. A template is written as its next number, for example <code>ABC-12</code>. The number at the end counts up, and leading zeros stay: <code>K-0099</code> is followed by <code>K-0100</code>. Each template is for clients or for items, and there can be several of each. Two templates cannot start the same way, so a scanned number always belongs to one of them. Changing a template sets its next number. Deleting it keeps the numbers already given.</p>
<p>Every category can have a template for its items, reusable items, consumables and kits alike. Choose it under ${g.path('Settings', 'Categories')} when you add or edit the category. One number stands for the item with all its pieces.</p>

${g.part(null, 'Using them')}
<ul>
    <li><strong>New client:</strong> the customer number field offers the next number. With several templates, choose one, or ${g.w('No number')}.</li>
    <li><strong>New item, or an item without a SKU:</strong> click ${g.w('Own number')} under the SKU field. The template of the category is selected already, and choosing another category offers the number of its template.</li>
    <li>A number typed or scanned into the field always comes first, so a barcode of the manufacturer stays the first choice. A SKU an item already has is never replaced.</li>
</ul>
<p>The number is given when you save, and the message after saving shows it. Two people who save at the same time get two different numbers. Numbers already in use by a client or an item are skipped, whatever their upper and lower case, and a number is never given again after its client or item was deleted.</p>
<p>The client and item imports have a tick box ${g.w('Give a number to entries without one')}, off at first. Items get the next number of the template of their category. When a client is created quickly on the Terminal or during checkout, it gets a number only if there is exactly one template for clients.</p>`,
    },
    'cost-valuation': {
        title: 'Cost & Valuation',
        body: (g) => html`
<p>The optional ${g.w('Cost & Valuation')} module lets you record what each item costs and see what your whole inventory is worth. Turn it on under ${g.path('Settings', 'Modules', 'Cost & Valuation')}.</p>

${g.part(null, 'Adding a cost to an item')}
${g.steps([
    html`Open an item and click ${g.w('Edit')} (Admin or Manager)`,
    html`On the ${g.w('Cost')} tab, enter the <strong>unit cost</strong>. Optionally add a <strong>purchase date</strong> and a <strong>useful life</strong> in months (used for depreciation on reusable items)`,
    html`Click ${g.w('Save Cost')}`,
])}
<p>The item's detail panel then shows its unit cost and the line value (unit cost times quantity).</p>

${g.part(null, 'Seeing your inventory value')}
<p>Click ${g.w('Configure')} on the module, or open ${g.path('Reports', 'Valuation')} (Admin and Manager), to see your <strong>total value</strong>, a <strong>book value</strong> after straight-line depreciation, and a table of the items that have a unit cost, with their category. Items without a unit cost are not in the table and not in the totals. You can set your preferred currency symbol on the Configure screen.</p>
${g.note('Depreciation applies only to reusable items that have both a purchase date and a useful life. Consumables are always valued at full cost.')}`,
    },
    forecasting: {
        title: 'Consumption Forecasting',
        body: (g) => html`
<p>The optional ${g.w('Consumption Forecasting')} module predicts when your consumable items will run out, so you can reorder in time. Turn it on under ${g.path('Settings', 'Modules', 'Consumption Forecasting')}.</p>
<p>The app keeps a usage history every time you consume or restock a consumable. It then works out an <strong>average daily usage</strong> over a recent window of days and projects a <strong>run-out date</strong> from your current stock.</p>

${g.part(null, 'Viewing the forecast')}
<p>Click ${g.w('Configure')} on the module, or open ${g.path('Reports', 'Forecast')} (Admin and Manager), to see each consumable with its average daily use, the days of stock remaining, and the projected run-out date, sorted soonest first. Items due to run out within two weeks are highlighted.</p>

${g.part(null, 'Setting the window')}
<p>On the Configure screen you can change the <strong>usage window</strong> (30 days by default). A shorter window reacts faster to recent changes; a longer window smooths out day-to-day swings.</p>
${g.note('The usage history is always recorded, even while the module is off, so a forecast is ready the moment you enable it.')}`,
    },
};
