// The user guide in English, chapter "Other systems" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const connect: ChapterText<'connect'> = {
    title: 'Other systems',
    webhooks: {
        title: 'Webhooks & Integrations',
        body: (g) => html`
<p>The optional ${g.w('Webhooks & Integrations')} module sends a small message to a web address (URL) of your choice whenever something happens in your inventory. Use it to connect ItemLogistics to tools like Slack, Zapier, or Make, or to your own scripts. Turn it on under ${g.path('Settings', 'Modules', 'Webhooks & Integrations')}.</p>

${g.part(null, 'Adding an endpoint')}
${g.steps([
    html`Click ${g.w('Configure')} on the module`,
    html`Enter the <strong>payload URL</strong> that should receive the messages`,
    html`Optionally enter a <strong>shared secret</strong> so the receiver can verify the message is genuine`,
    html`Tick the <strong>events</strong> you want to send (checkout, check in, lost, found, written off, consumed, restocked, low stock, item created, updated, or deleted)`,
    html`Click ${g.w('Add')}. Use the <strong>Test</strong> button on a row to send a sample message and confirm it arrives`,
])}
<p>Each message is sent as JSON and includes the event name, a timestamp, and details of the item. When a single piece with a ${g.see('serial-numbers', 'serial number')} was booked, <code>data</code> also has <code>serialNumber</code>; without one it is left out. When a check-in is undone, a checkout is sent again, and its <code>data</code> has <code>"undone": true</code>. When you set a shared secret, the app adds a signature header (<code>X-InventoryStore-Signature</code>) so the receiving system can confirm the message really came from your app and was not changed in transit.</p>
<p>Messages are sent one at a time per endpoint, oldest first, each as soon as the receiver answered the one before. A single change usually arrives within a second or two; a long list (for example 200 rows booked with Scan several) takes as long as the receiver needs to answer them, and changes made meanwhile arrive after it. While the receiver cannot be reached, the messages wait and the app tries again after 1, 5, 15 and then every 60 minutes; once the receiver is back, they arrive in the order of the changes. A message the receiver answers with HTTP 408, 425, 429 or a 5xx status (for example 500) is tried again after 1, 5, 15 and 60 minutes, or later when the receiver asks for it with a <code>Retry-After</code> header (at most an hour), and newer messages can arrive before it. After such an answer the next message to that endpoint waits about a second. Any other error answer (for example 400, 401, 403 or 404) is not tried again. Messages older than 24 hours are no longer sent. Turning the webhooks module off, or disabling or deleting an endpoint, also drops the messages still waiting for it.</p>
<p>A message can arrive twice, for example when the app is restarted while it is being sent. Every message has an <code>X-ItemLogistics-Delivery</code> header with a key that stays the same when the message is sent again, so the receiving system can skip a message it already has.</p>`,
    },
    'public-api': {
        title: 'Public API',
        body: (g) => html`
<p>The optional ${g.w('Public API')} module lets other systems, such as a scale, a script, or a spreadsheet tool, look up your consumable items and record how much was used, without anyone signing in. It only works with <strong>consumable items</strong>. Reusable items and kits are not available through it. Turn it on under ${g.path('Settings', 'Modules', 'Public API')} (Admin only).</p>

${g.part(null, 'Creating a key')}
${g.steps([
    html`Click ${g.w('Configure')} on the module`,
    html`Type a name that says what the key is for, for example "Kitchen scale", and click ${g.w('Create')}`,
    html`Copy the key that appears. <strong>It is only shown once.</strong> The app keeps a scrambled version so nobody, including you, can read it back later`,
])}
<p>Whatever is using the API sends the key with every request in a header called <code>X-Api-Key</code>. It can also be sent as a Bearer token. Use a separate key for each system so you can switch one off without affecting the others.</p>

${g.part(null, 'Keeping keys under control')}
<ul>
    <li>${g.w('Last used')} shows when each key was most recently used, so you can spot keys that are no longer needed.</li>
    <li><strong>Rotate</strong> issues a brand new key for the same entry. You choose how many hours the old key keeps working, which gives you time to update the other system without a gap. Enter 0 to cut the old key off right away.</li>
    <li>${g.w('Disable')} pauses a key without deleting it. ${g.w('Delete')} removes it for good.</li>
</ul>

${g.part(null, 'What it can do')}
<ul>
    <li>List consumables, or find one by its ID or SKU</li>
    <li>Record usage, which takes the amount out of stock</li>
    <li>Add stock back, for example to fix an over-reported use</li>
</ul>
<p>Every use or restock done through the API appears in the activity log and the usage history, labelled with the name of the key, for example <em>api:Kitchen scale</em>. Low stock alerts and webhooks fire just as they do for changes made in the app.</p>
<p>Each key may send 600 requests at once, then 20 a second. Requests above that are refused with <code>RATE_LIMITED</code> until the key has room again.</p>

${g.part(null, 'Error messages')}
<p>When something goes wrong, the API answers with a short code and a plain message, so the other system can react properly. For example, asking to use more than is in stock returns <code>INSUFFICIENT_QUANTITY</code> along with how many were requested and how many are available.</p>
${g.table(['Code', 'Meaning'], [
    [html`<code>INSUFFICIENT_QUANTITY</code>`, 'Not enough in stock for the amount requested'],
    [html`<code>INVALID_QUANTITY</code>`, 'The amount must be a whole number greater than zero'],
    [html`<code>ITEM_NOT_FOUND</code>`, 'No item matches that ID or SKU'],
    [html`<code>NOT_CONSUMABLE</code>`, 'The item is a reusable item or a kit'],
    [html`<code>MISSING_API_KEY</code> / <code>INVALID_API_KEY</code>`, 'No key was sent, or the key is not recognised'],
    [html`<code>API_KEY_DISABLED</code>`, 'The key has been disabled'],
    [html`<code>API_DISABLED</code>`, 'The Public API module is switched off'],
    [html`<code>RATE_LIMITED</code>`, html`Too many requests with this key; wait the seconds given in the <code>Retry-After</code> header`],
])}

${g.part(null, 'Full documentation')}
<p>Click ${g.w('Open API documentation')} on the module's settings page, or go to <code>/api/docs</code> on your server, for the complete list of requests with an interactive page where you can try them out. Use the <strong>Authorize</strong> button on that page to enter a key. The page is only available while the module is on.</p>`,
    },
};
