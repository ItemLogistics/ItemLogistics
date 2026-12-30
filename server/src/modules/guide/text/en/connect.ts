// The user guide in English, chapter "Other systems" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const connect: ChapterText<'connect'> = {
    title: 'Other systems',
    webhooks: {
        title: 'Webhooks & Integrations',
        body: (g) => html`
<p>With webhooks, the app sends a message to another system as soon as something happens in the inventory. That can be a chat, a service such as Zapier, or a script of your own. Only Admins set them up.</p>
${g.steps([
    html`Open ${g.path('Settings', 'Modules', 'Webhooks & Integrations')} and click ${g.w('Configure')} (the gear).`,
    html`Under ${g.w('Payload URL')}, enter the address that receives the messages.`,
    html`If the receiver should be able to check that a message is genuine, also fill in ${g.w('Shared secret')}.`,
    html`Under ${g.w('Events')}, untick what should not be sent, then click ${g.w('Add')}.`,
    html`Click ${g.w('Send test')} (the paper plane) in the list. The answer of the receiver is shown.`,
])}
<p>${g.w('Edit')} (the pencil) changes the address, the secret and the events of an entry. The stored secret is not shown. If the field stays empty, it is kept; ${g.w('Send without a signature')} removes it. Messages that are still waiting go to the new address. What the receiver refused, for example with 404, is not sent again.</p>
<p>${g.w('Disable')} switches an entry off without deleting it, ${g.w('Enable')} switches it on again. Disabling or deleting an entry drops the messages that are still waiting for it. What happens while it is disabled is not sent later.</p>

${g.part(null, 'The events')}
${g.table(['Event', 'When it is sent'], [
    [html`<code>item.checkout</code>`, 'Something was checked out, or a return was undone'],
    [html`<code>item.checkin</code>`, 'Something was returned'],
    [html`<code>item.lost</code>, <code>item.found</code>`, 'Something was marked as lost or found'],
    [html`<code>item.writtenoff</code>`, html`Something was written off. If it was not lost before, the data has <code>direct</code>, and for a piece in check the check place in <code>inCheck</code>. For a piece from the shelf <code>checkedOutBy</code> is empty`],
    [html`<code>item.consumed</code>, <code>item.restocked</code>`, 'Stock was used up or added'],
    [html`<code>item.lowstock</code>`, 'After usage, a consumable is at or below its minimum quantity. Sent again with every further usage'],
    [html`<code>kit.checkout</code>`, 'A kit was checked out'],
    [html`<code>maintenance.out</code>, <code>maintenance.returned</code>`, 'Something was sent out for maintenance or came back from it'],
    [html`<code>software.due</code>`, html`${g.see('software')} with an end that is near or past, or a regular check that is due. Once a day from 07:00, a message for each`],
    [html`<code>item.created</code>, <code>item.updated</code>, <code>item.deleted</code>`, 'An item was added, changed or deleted'],
])}
<p>The events of kits, of maintenance and of software can be chosen while their module is on. For the consumables in a kit, <code>item.consumed</code> and, at the minimum, <code>item.lowstock</code> are sent too when it is handed out. When a kit comes back, only <code>item.restocked</code> is sent, for the consumables that were not used.</p>

${g.part(null, 'What a message holds')}
<p>Each message is a <code>POST</code> with JSON. <code>event</code> is the name of the event, <code>timestamp</code> the time and <code>data</code> the details. If a piece with a ${g.see('serial-numbers', 'serial number')} was booked, <code>data</code> also has <code>serialNumber</code>. After an undone return it has <code>"undone": true</code>.</p>
<ul>
    <li><code>X-ItemLogistics-Delivery</code> is an ID for each message. A message can arrive twice, and then the ID is the same.</li>
    <li><code>X-ItemLogistics-Event</code> is the name of the event.</li>
    <li><code>X-ItemLogistics-Signature</code> is there with a shared secret: <code>sha256=</code> and the HMAC-SHA256 of the body.</li>
</ul>

${g.part(null, 'If the receiver does not answer')}
<ul>
    <li><strong>It cannot be reached:</strong> the messages wait. The app tries again after 1, 5 and 15 minutes, then every hour. The order stays.</li>
    <li><strong>It answers with 408, 425, 429 or 5xx:</strong> the app tries again after 1, 5, 15 and 60 minutes, then no more. Newer messages can arrive before it.</li>
    <li><strong>It answers with another error:</strong> the message is not sent again.</li>
</ul>
<p>After 24 hours a message is dropped. Switching the module off also drops the messages that are waiting.</p>`,
    },
    'public-api': {
        title: 'Public API',
        body: (g) => html`
<p>Through the API, other systems can read the stock of consumables and book usage, for example a scale or a script. Reusable items and kits are not available there. Only Admins set up the API.</p>

${g.part(null, 'Creating a key')}
<p>Every system needs a key. With a key for each system, one can be switched off without affecting the others.</p>
${g.steps([
    html`Open ${g.path('Settings', 'Modules', 'Public API')} and click ${g.w('Configure')} (the gear).`,
    html`Under ${g.w('Create key')}, enter a name, for example "Kitchen scale", and click ${g.w('Create')}.`,
    html`Click ${g.w('Copy')} and enter the key in the other system.`,
])}
${g.warn('The key is shown only once. If it is lost, only a new one helps.')}

${g.part(null, 'Managing the keys')}
<ul>
    <li>${g.w('Last used')} shows which keys are still in use.</li>
    <li>${g.w('Rotate: issue a new key')} (the round arrows) replaces a key. The app asks for how many hours the old one should keep working. With 0 it stops at once.</li>
    <li>${g.w('Disable')} (the pause sign) switches a key off, and ${g.w('Enable')} (the play sign) switches it on again.</li>
    <li>${g.w('Delete')} (the bin) removes it for good.</li>
</ul>

${g.part(null, 'Using the API')}
<p>The base address is on the same page and ends with <code>/api/v1</code>. The key goes into the header <code>X-Api-Key</code> of every request, or is sent as a Bearer token.</p>
${g.code('curl -H "X-Api-Key: inv_…" "https://inventory.example.com/api/v1/consumables?lowStock=true"')}
<p>The API can list consumables, find one by its ID or SKU, take stock out and add stock. ${g.w('Open API documentation')} shows all requests and can try them out. There, click <strong>Authorize</strong> first and enter the key.</p>
<p>Every booking appears in the activity log with the name of the key, for example <em>api:Kitchen scale</em>. Notifications and webhooks work as for bookings in the app.</p>

${g.part(null, 'Error messages')}
<p>An error comes with a code and a sentence in English.</p>
${g.table(['Code', 'Meaning'], [
    [html`<code>MISSING_API_KEY</code>, <code>INVALID_API_KEY</code>`, 'The key is missing or wrong'],
    [html`<code>API_KEY_DISABLED</code>`, 'The key is switched off'],
    [html`<code>API_DISABLED</code>`, 'The module is switched off'],
    [html`<code>ITEM_NOT_FOUND</code>`, 'There is no consumable with this ID or SKU'],
    [html`<code>NOT_CONSUMABLE</code>`, 'The item is a reusable item or a kit'],
    [html`<code>INVALID_QUANTITY</code>`, 'The quantity must be a whole number above 0'],
    [html`<code>INSUFFICIENT_QUANTITY</code>`, 'Not enough in stock. The answer says how much there is'],
    [html`<code>CONFLICT</code>`, 'The booking was refused, and nothing was booked. The sentence says why'],
    [html`<code>INVALID_REQUEST</code>`, 'The request cannot be read'],
    [html`<code>RATE_LIMITED</code>`, html`Too many requests. Wait the seconds in <code>Retry-After</code>`],
    [html`<code>DATABASE_BUSY</code>`, 'Nothing was booked. Try again'],
    [html`<code>RESULT_UNKNOWN</code>`, 'The connection to the database broke while saving. Check the stock before you send the booking again'],
    [html`<code>INTERNAL_ERROR</code>`, html`An error in the app. <code>sudo journalctl -u itemlogistics</code> on the server has the details`],
])}
<p>A key can send 600 requests at once, then 20 a second.</p>`,
    },
};
