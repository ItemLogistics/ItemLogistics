// The user guide in English, chapter "Numbers and costs" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const numbers: ChapterText<'numbers'> = {
    title: 'Numbers and costs',
    'job-numbers': {
        title: 'Job Numbers',
        body: (g) => html`
<p>With job numbers the app records which job an item went out for. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Job Numbers')}.</p>

${g.part(null, 'Entering a job number')}
<p>The field ${g.w('Job number')} is there when something is checked out or used up: in the item, in the scan window and on the ${g.see('terminal', g.w('Terminal'))}. It may stay empty. Any text of up to 50 characters will do.</p>

${g.part(null, 'Finding what a job needed')}
<ul>
    <li><strong>For one item:</strong> open it and choose the tab ${g.w('Jobs')}. It lists the date, the person, what was done and the quantity. Click a job number above the list, or type into the filter, to see only that job. Kits do not have this tab.</li>
    <li><strong>For all items:</strong> open ${g.path('Reports', 'Jobs')}, see ${g.see('reports')}.</li>
</ul>
${g.note('Only what was booked with a job number is listed.')}`,
    },
    'number-templates': {
        title: 'Number Templates',
        body: (g) => html`
<p>With number templates the app gives new clients and items a number of your own, such as <code>K-0100</code>. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Number Templates')}.</p>

${g.part(null, 'Adding a template')}
<p>Admins and Managers do this under ${g.path('Settings', 'Number Templates')}.</p>
${g.steps([
    html`Click ${g.w('Add Template')}.`,
    html`Choose ${g.w('Clients')} or ${g.w('Items')} under ${g.w('For')}.`,
    html`Enter the first number under ${g.w('Next number')}, for example <code>K-0001</code>. It must end with digits.`,
    html`Click ${g.w('Add')}.`,
])}
<p>The number at the end counts up, and zeros in front stay: <code>K-0099</code> is followed by <code>K-0100</code>. There can be several templates, but no two may start the same way.</p>
<p>A category can have a template for its items. Choose it under ${g.path('Settings', 'Categories')} in the field ${g.w('Number template')}, see ${g.see('manage-categories')}.</p>
<p>Editing a template changes its next number. If a template is deleted, the numbers it has given stay.</p>

${g.part(null, 'Giving a number')}
<ul>
    <li><strong>New client:</strong> the next number is chosen below the customer number. With several templates, choose one, or ${g.w('No number')}.</li>
    <li><strong>Item without a SKU:</strong> click ${g.w('Own number')} below the field ${g.w('SKU / Barcode')} when adding or editing it. The template of the category is chosen already.</li>
    <li><strong>Import from a file:</strong> tick ${g.w('Give a number to entries without one')}. Items get the number from the template of their category.</li>
</ul>
<p>The number is given when saving, and the message then shows it. A number that is typed or scanned always comes first. Numbers already in use are skipped.</p>
<p>A client created on the ${g.see('terminal', g.w('Terminal'))} or while checking out gets a number only if there is exactly one template for clients.</p>
${g.note(html`One number stands for the item with all its pieces. To tell the pieces apart, use ${g.see('serial-numbers', 'serial numbers')}.`)}`,
    },
    'cost-valuation': {
        title: 'Cost & Valuation',
        body: (g) => html`
<p>The app can store what an item cost and add up what the whole inventory is worth. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Cost & Valuation')}.</p>

${g.part(null, 'Entering a cost')}
<p>Admins and Managers enter the cost of an item.</p>
${g.steps([
    html`Open the item, click ${g.w('Edit')} and choose the tab ${g.w('Cost')}.`,
    html`Enter the ${g.w('Unit Cost')}, the price of one piece.`,
    html`For a reusable item that loses value over time, also enter ${g.w('Purchase Date')} and ${g.w('Useful Life')} in months.`,
    html`Click ${g.w('Save Cost')}. The button ${g.w('Save')} of the window does not save the cost.`,
])}
<p>The item then has a tab ${g.w('Cost')} with the unit cost and the ${g.w('Line Value')}: the unit cost times the quantity.</p>

${g.part(null, 'Seeing the value of the inventory')}
<p>Admins and Managers open ${g.path('Reports', 'Valuation')}. Above the table of the items stand three figures:</p>
<ul>
    <li>${g.w('Total value')}: what all items cost.</li>
    <li>${g.w('Book value')}: what they are still worth today. The value falls evenly over the useful life.</li>
    <li>${g.w('Items costed')}: how many items have a cost. Items without one are not included.</li>
</ul>
<p>The value falls only for reusable items with a purchase date and a useful life. All others count with their full cost.</p>
${g.note(html`The currency is set by an Admin: ${g.path('Settings', 'Modules', 'Cost & Valuation')}, ${g.w('Configure')}, field ${g.w('Currency symbol')}.`)}`,
    },
    forecasting: {
        title: 'Consumption Forecasting',
        body: (g) => html`
<p>The forecast shows which consumables run out soon, so that they can be ordered in time. An Admin turns the module on under ${g.path('Settings', 'Modules', 'Consumption Forecasting')}.</p>

${g.part(null, 'Reading the forecast')}
<p>Admins and Managers open ${g.path('Reports', 'Forecast')}. What runs out first stands at the top. Items that last no longer than two weeks are marked.</p>
<ul>
    <li>${g.w('Avg/Day')}: how much is used on an average day.</li>
    <li>${g.w('Days Left')}: how long the stock lasts at that rate.</li>
    <li>${g.w('Projected Run-out')}: the day on which it will be used up.</li>
</ul>
<p>The report lists only consumables that were used in the period it looks at. What came back unused with a kit does not count as used.</p>

${g.part(null, 'Changing the period')}
<p>The average is taken from the last 30 days. An Admin changes this on the module with ${g.w('Configure')}, in the field ${g.w('Usage window (days)')}. A short period follows changes quickly. A long one evens out single large withdrawals.</p>
${g.note('What is used is recorded even while the module is off. So there is a forecast as soon as it is turned on.')}`,
    },
};
