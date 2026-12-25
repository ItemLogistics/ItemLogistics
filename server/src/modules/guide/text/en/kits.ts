// The user guide in English, chapter "Kits and maintenance" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const kits: ChapterText<'kits'> = {
    title: 'Kits and maintenance',
    kits: {
        title: 'Kits & Bundles',
        body: (g) => html`
<p>The optional ${g.w('Kits & Bundles')} module lets you group several items into a single <strong>kit</strong>, so you can hand them out or use them up all at once instead of one item at a time. Think of a kit as a shell that points to other items, for example a "New Hire Kit" that contains a laptop, a charger, and a welcome pack. Turn it on under ${g.path('Settings', 'Modules', 'Kits & Bundles')}.</p>
<p>A kit can mix item types freely. It can hold reusable items (which come back), consumable items (which get used up), or both. A kit does not hold any stock of its own. What it can do depends entirely on the items inside it.</p>

${g.part(null, 'Creating a kit')}
${g.steps([
    html`On the ${g.w('Inventory')} page, click ${g.w('Add Item')} (Admin or Manager)`,
    html`Choose ${g.w('Kit')} as the item type, give it a name, and save`,
    html`Open the new kit, click ${g.w('Edit')}, and use the ${g.w('Kit Items')} box to search for items and add them`,
    'For each item, set how many are needed for one kit (the "per kit" amount)',
])}
<p>You add the items in the Edit screen because the kit needs to exist first before you can link things to it. You can add or remove items, and change the per-kit amounts, any time. A kit cannot contain another kit.</p>

${g.part(null, 'How many kits you can build')}
<p>The kit's ${g.w('Available')} number tells you how many complete kits you could put together right now. It is set by the item you have the least of. For example, if one kit needs 2 of an item and you only have 5 in stock, you can build 2 kits from that item. The scarcest item always decides the total.</p>

${g.part(null, 'Checking out a kit')}
<p>Open the kit, enter a borrower, choose how many kits, and click ${g.w('Check Out')}. The app then does the right thing for each item inside:</p>
<ul>
    <li>${g.w('Reusable items')} are checked out and tracked, so they can be returned later.</li>
    <li><strong>Consumable items</strong> are used up straight away, the same as if you had consumed them on their own.</li>
</ul>
<p>When you <strong>check the kit back in</strong>, every reusable item inside comes back in one step. You can also <strong>mark a whole kit as lost</strong>, which marks all of its reusable items that are still out lost together (Admin or Manager).</p>
<p>The parts can also come back one by one, through ${g.see('scan-several')} or the ${g.w('Active Checkouts')} of the single item. The kit stays checked out until you check it in, so do that when the last part is back. What came back before is not booked twice.</p>
<p>By default, consumable items are not restored when a kit comes back, because they were treated as used when the kit went out. If you want to account for what was really used, switch on consumable reconciliation (see below).</p>

${g.part(null, 'Counting what was used when a kit comes back')}
<p>Often a kit goes out with more supplies than it needs, and some come back unused. <strong>Consumable reconciliation</strong> lets you record what was actually used so the leftover goes back into stock instead of being written off.</p>
<p>Turn it on under ${g.path('Settings', 'Modules', 'Kits & Bundles', 'Configure')}. Tick ${g.w('Reconcile consumables at check-in')}, and choose what is counted:</p>
<ul>
    <li>${g.w('Used')}: when a kit comes back you enter how many of each consumable were used.</li>
    <li><strong>Remaining</strong>: you enter how many of each consumable came back unused.</li>
</ul>
<p>With reconciliation on, checking a kit in opens a short pop-up that lists each consumable, with a plus and minus button to set the count for each one. Whatever was not used is added straight back to stock. You can also tap ${g.w('Skip for now')} to check the kit in right away and count it later; the button is there while ${g.see('reports')} is on. Until the count, everything that went out counts as used.</p>
<p>Any kit you skip is flagged and appears on the ${g.w('Reconciliation')} report (see ${g.see('reports')}). An Admin or Manager opens it from there, enters how many of each item came back unused, and the leftover returns to stock. Counting later always asks for what is left, also if ${g.w('Used')} is chosen.</p>

${g.part(null, 'When stock runs short')}
<p>If you ask for more kits than you can build, the app stops and shows you exactly which items are short. What happens next depends on the setting <strong>Allow checking out / using a partial kit</strong>, which an Admin or Manager sets on the kit's Edit screen:</p>
<ul>
    <li>${g.w('Off')} (the default): a kit must be complete to go out. You are told what is missing and can cancel.</li>
    <li>${g.w('On')}: you can choose ${g.w('Proceed with available')}, and the app hands out or uses only the items that are in stock.</li>
</ul>

${g.part(null, 'Kits on the Terminal')}
<p>Kits work on the ${g.see('terminal', g.w('Terminal'))} too. Staff can scan or search for a kit and check it out or check it back in as a single unit, with the same low-stock prompts. If consumable reconciliation is on, checking a kit in on the Terminal shows the same count pop-up, with a ${g.w('Skip for now')} option. When the last part comes back through ${g.see('scan-several')}, the Terminal offers to open the kit, so that you can check it in. If you return the parts with the ${g.w('Check In')} button of each item, open the kit yourself afterwards and check it in.</p>

${g.part(null, 'Incomplete Kits report')}
<p>While the module is on, ${g.w('Reports')} gains an ${g.w('Incomplete Kits')} tab. It lists every kit that cannot be built right now, along with the exact items that are short and how many more you need. Kits with no items added yet show up here too. It is a quick way to see what to reorder so your kits are ready when you need them.</p>
${g.note(html`Turning the module off later does not delete any kits you already made. The Kit option and the kit report disappear, and a kit can no longer be checked out or marked as lost, nor can its items be changed. A kit that is still out can be checked in, but its consumables are not counted then: everything that went out counts as used, and the kit does not appear on the ${g.w('Reconciliation')} report later. Switch the module back on to manage your kits again.`)}`,
    },
    maintenance: {
        title: 'Maintenance',
        body: (g) => html`
<p>${g.w('Maintenance')} reminds you when a reusable item is due for service. Set the schedule on the ${g.w('Maintenance')} tab of the item's Edit screen. From then on, scanning or checking out the item shows a warning when service is due. In the item's window you send pieces out for maintenance and take them back; meanwhile they are not available. The service companies are listed under ${g.path('Settings', 'Vendors')}, and ${g.path('Reports', 'Maintenance Due')} shows what is due, overdue or out.</p>`,
    },
};
