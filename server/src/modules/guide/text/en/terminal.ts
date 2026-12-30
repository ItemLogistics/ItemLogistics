// The user guide in English, chapter "Terminal" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const terminal: ChapterText<'terminal'> = {
    title: 'Terminal',
    terminal: {
        title: 'Terminal',
        body: (g) => html`
<p>The Terminal is a page with large buttons for handing out and taking back, for example on a tablet at the counter. Admins, Managers and Staff can use it.</p>
${g.picture('terminal', 'An item on the Terminal: its stock, the field for the borrower, the quantity and the large button for checking out')}

${g.part(null, 'Open it')}
<ul>
    <li><strong>From the app:</strong> tap the tablet icon at the top right. On a phone it is under ${g.path('Menu', 'Terminal')}.</li>
    <li><strong>On a fixed device:</strong> open the address with <code>/terminal</code> at the end, for example <code>http://&lt;your-server-ip&gt;:5050/terminal</code>. Install the page ${g.see('phone-app', 'as an app')} or save it as a bookmark.</li>
</ul>
<p>Whoever signs in there stays on the Terminal. The red button with the arrow at the top right is ${g.w('Log out')}. After that the next person can sign in. The button with the house, ${g.w('Go to main app')}, leads to the other pages.</p>

${g.part(null, 'Check out')}
${g.steps([
    html`Scan the item. Or type its name or SKU and choose it from the list. The button with the camera, ${g.w('Scan with camera')}, uses the camera of the device.`,
    html`Enter under ${g.w('Borrower')} who gets it.`,
    'Set the quantity.',
    html`Tap ${g.w('Check Out')}.`,
    html`Tap ${g.w('Next item')}, or simply scan the next one.`,
])}
<p>If nothing is left, the card says ${g.w('Out of stock')}, and the button cannot be tapped.</p>
<p>Does one client get several items? Tap ${g.w('Pick a client first')}. Every item is then checked out to this client. After 10 minutes without a scan the client is removed.</p>

${g.part(null, 'Check in')}
<p>Scan the item. Under ${g.w('Currently out')}, tap ${g.w('Check In')} beside the person who brings it back.</p>

${g.part(null, 'Use up and refill')}
<p>Scan a consumable and set the quantity. The red button with the minus is ${g.w('Consume (use stock)')}. The button with the plus is ${g.w('Restock (add stock)')}, only for Admins and Managers.</p>

${g.part(null, 'Kits')}
<p>Open the ${g.see('kits', 'kit')}, enter who gets it, set ${g.w('Number of kits')} and tap ${g.w('Check Out Kit')}. If parts are short, the Terminal lists them. If the kit may go out incomplete, tap ${g.w("Use what's available")}. Kits come back under ${g.w('Kits out')}.</p>

${g.part(null, 'Pieces with a serial number')}
<p>Scan the ${g.see('serial-numbers', 'serial number')} instead of the item. The card then shows this one piece, where it is and who has it. What you tap applies only to this piece.</p>

${g.part(null, 'Move items')}
<ul>
    <li><strong>One item:</strong> scan the item, then the ${g.see('location-labels', 'label of the shelf')}. Tap ${g.w('Move to {0}', '…')}.</li>
    <li><strong>A box with everything in it:</strong> scan the label of the box, then the label of the shelf. Tap ${g.w('Move to {0}', '…')}.</li>
    <li><strong>For checking:</strong> scan the item, then the label of the ${g.see('check-places', 'check place')}. Tap ${g.w('From the shelf into check')}. If somebody still has the item, the button says ${g.w('Return from {0}, then into check', '…')}.</li>
    <li><strong>Check finished:</strong> scan the item. Under ${g.w('Currently out')}, tap ${g.w('OK, back to stock')}.</li>
    <li><strong>Look only:</strong> the label of a shelf alone shows what is in it.</li>
</ul>

${g.part(null, 'What Staff can do')}
<p>${g.w('Staff')} is the role for people who only hand out and take back. They can check out, check in, use up and move items, and put them into check. They cannot refill, change items, or open reports and settings. An admin chooses the role under ${g.path('Settings', 'Users', 'Add User')}. All roles are compared under ${g.see('roles')}.</p>`,
    },
    'scan-several': {
        title: 'Scan several items',
        body: (g) => html`
<p>With ${g.w('Scan several')} you hand out, take back or put away many items in one go. Everything you scan goes into a list, and you book the list at the end. Admins, Managers and Staff can use it.</p>

${g.part(null, 'In short')}
${g.steps([
    html`Tap ${g.w('Scan several')}. The button is on the ${g.see('terminal', g.w('Terminal'))}, in the field at the top of every page and in the scan window. On a phone or a small tablet, first tap ${g.w('Scan')} at the bottom.`,
    'Scan the items, one after the other.',
    html`Say under ${g.w('Where to')} where they go: scan a shelf, or enter who gets them. For a return, leave it empty.`,
    'Read the big button. It says what will be booked. Then tap it.',
])}
${g.picture('several', 'Four scanned items in a list, below them the client who gets them and the button that books all of them')}
<p>${g.w('One at a time')} leads back to scanning single items. The list stays until it is booked.</p>

${g.part(null, 'Fill the list')}
<ul>
    <li>The newest item is at the top. Scanning an item again adds one more piece.</li>
    <li>Change the quantity with <strong>−</strong> and <strong>+</strong> or type it.</li>
    <li>The cross on a row takes the item out. ${g.w('Empty the list')} removes all of them. ${g.w('Undo')} brings them back for a few seconds.</li>
    <li>A short beep means: the item is in the list. Two low beeps mean: it is not. The page then names the code. Scan it again or look for the item by name.</li>
    <li>Each piece with a serial number is in the list only once.</li>
    <li>A list holds up to 200 rows.</li>
</ul>
<p><strong>With the camera:</strong> it stays on until you stop it. On the Terminal, tap the red button in the corner of the picture (${g.w('Stop camera')}). In the scan window, tap ${g.w('Stop')}. A label counts once while it is in the picture. For one more piece, take the label out of the picture for a moment and show it again.</p>
<p><strong>With a barcode scanner:</strong> just scan, no matter where the cursor is. When the list is complete, press <kbd>Enter</kbd> in the empty search field to book it.</p>

${g.part(null, 'Say where the items go')}
${g.table([g.w('Where to'), 'What happens'], [
    ['A name or a customer number', 'The items are checked out to this person. Consumables are used up'],
    [html`The ${g.see('location-labels', 'label of a shelf')}`, 'The items are put there. What was checked out is returned there'],
    [html`The label of a ${g.see('check-places', 'check place')}`, 'The items go into check'],
    ['Nothing', 'What was checked out is returned. What was in check is released'],
])}
<p>A ${g.see('job-numbers', g.w('Job number'))} applies to the whole list. The cross beside a shelf removes it.</p>
<p>The camera never replaces a shelf or client that is already set. Remove it first, then scan the new one.</p>
<p>After 10 minutes without a scan the client has to be chosen again. Until then the list is not booked.</p>

${g.part(null, 'Read the button')}
<p>The button says what happens to all rows, for example ${g.w('Check out {0} to {1}', 6, 'Muster GmbH')}, ${g.w('Put {0} on {1}', 5, 'A3')} or ${g.w('Return {0}', 3)}. If something is missing, it says that instead, for example ${g.w('Scan a shelf or enter who gets it')}.</p>

${g.part(null, 'Take items back')}
<ul>
    <li><strong>Only a part comes back:</strong> set the quantity to the pieces that are there. The rest stays checked out.</li>
    <li><strong>Several people have the item:</strong> the row asks ${g.w('Several people have it. Whose is it?')} Tap the name.</li>
    <li><strong>Onto another shelf:</strong> the usual place of the item stays while pieces are still there. To change it, tap ${g.w('Move all pieces to {0} instead', '…')}.</li>
</ul>

${g.part(null, 'Kits and boxes')}
<p>A kit cannot be in the list. Tap ${g.w('Open kit')} in the message and book the kit on its own. The parts of a kit can come back in the list one by one. When all parts are back, the app says so. Tap ${g.w('Open kit')} and check the kit in to finish.</p>
<p>In the list, the label of a box only says where the items go. To move the box itself, tap ${g.w('One at a time')} first.</p>

${g.part(null, 'If something goes wrong')}
<ul>
    <li><strong>A row turns red:</strong> nothing was booked, not even the other rows. The reason is under the button. Correct or remove the row, then tap the button again.</li>
    <li><strong>The connection breaks while booking:</strong> the list is locked, because it may already be booked. Tap ${g.w('Send again')}. It is never booked twice.</li>
    <li><strong>You do not want to book it any more:</strong> tap ${g.w('Discard')}. The app first asks the server whether the list was booked.</li>
</ul>
<p>A locked list stays on this device for 30 days, also after closing the page. It is never sent by itself. Only the account that made it can send it.</p>
${g.warn(html`A list that was not sent yet is lost when the page is closed or loaded again. ${g.w('Log out')} on the Terminal also removes your locked lists. It asks first.`)}`,
    },
    'scan-tasks': {
        title: 'A view for each task',
        body: (g) => html`
<p>With this module the scan window and the ${g.see('terminal', g.w('Terminal'))} ask first what is to be done. After that every scan means the same. Admins, Managers and Staff can use the views.</p>

${g.part(null, 'Choose a view')}
<p>Tap ${g.w('Scan')} at the bottom of the phone, or ${g.w('Open Camera')} or ${g.w('Scan several')} in the field at the top. The first time, ${g.w('What is next?')} offers the views:</p>
${g.table(['View', 'What it is for'], [
    [g.w('Check Out'), 'Hand out many items to one person'],
    [g.w('Check In'), 'Take back many items, back in stock or into check'],
    [g.w('Review'), 'Decide about returned items one by one: good, or not'],
    [g.w('Parts and software'), html`Put parts into a device or take them out, and the software on it. Named ${g.w('Parts')} or ${g.w('Software')} if only one of the two modules is on`],
    [g.w('Everything'), html`Scanning as without this module: ${g.w('One at a time')} or ${g.see('scan-several', g.w('Scan several'))}, where the shelf or the client decides what happens`],
])}
<p>The next time the same view opens. Each device keeps it for each account. To change it, tap another view, or ${g.w('Other view')} on a phone. A scan never changes the view.</p>
<p>While scanned items are not booked yet, the view stays. Book them or tap ${g.w('Empty the list')} first.</p>

${g.part(null, 'Hand out items')}
${g.steps([
    html`Open ${g.w('Check Out')}.`,
    html`Scan the customer number, or enter the client or a name under ${g.w('Client')}. This can also be done after the items.`,
    'Scan the items, one after the other.',
    html`Read the big button, for example ${g.w('Check out {0} to {1}', 6, 'Muster GmbH')}, and tap it.`,
])}
<p>Nothing is ever returned here, even while the field for the client is empty. The button then says ${g.w('Scan or enter who gets it')}.</p>
<p>If another client is scanned while items wait, the page asks what is meant. The items can be checked out first, all go to the other client, or nothing changes. Until this is answered, no scan counts.</p>

${g.part(null, 'Take back items')}
${g.steps([
    html`Open ${g.w('Check In')}.`,
    html`Choose ${g.w('Back in stock')} or ${g.w('Needs a check')}. If there are several check places, choose one. Each says how many pieces are in check there. Scanning the label of a check place does the same.`,
    'Scan the items, one after the other. Each row says who had the item and since when. Whose it was only has to be chosen when several people have it.',
    html`If one item differs, tap ${g.w('Needs a check')} in its row.`,
    html`Read the big button, for example ${g.w('{0} back in stock', 9)}, ${g.w('{0} to check at {1}', 1, 'Workbench')}, and tap it.`,
])}
<p>The first choice also counts for the items scanned before it, a later one only for those that follow. The check place is always one for the whole list. Without a ${g.see('check-places', 'check place')} there is nothing to choose, and everything goes back to its usual place.</p>
<p>An item that is not checked out is no row. With ${g.w('From the shelf into check')} it can go to the check place all the same. A device comes back with the parts in it.</p>
<p>An Admin can set what is chosen at first, under ${g.path('Settings', 'Modules', 'Scan Views')}: ${g.w('Ask each time')}, ${g.w('Back in stock')} or ${g.w('Needs a check')}.</p>

${g.part(null, 'Check returned items')}
<p>${g.w('Review')} shows everything that is in check, by check place, with what has waited longest at the top. It is offered while there is a ${g.see('check-places', 'check place')} or something is in check.</p>
${g.steps([
    html`Open ${g.w('Review')}.`,
    'Scan an item, or tap it. It opens at the top, and says since when it waits, who had it, its note and how many parts are inside.',
    html`If it is good, tap ${g.w('OK, back to stock')}. It is available again at once, with the parts in it.`,
    html`If not, tap ${g.w('Not OK')}. Choose a condition or another check place, or write a note, and tap ${g.w('Save')}. It stays in check.`,
])}
<p>Each decision is booked at once. A scan never decides anything. Of several pieces without a serial number, enter how many are good.</p>
<p>If the item has a condition, choose whether it keeps it: ${g.w('OK, remove "{0}"', 'Defective')} or ${g.w('OK, keep "{0}"', 'Defective')}. ${g.w('Undo')} puts an item back into check. It is not offered once a condition was removed.</p>
<p>The label of a check place shows only what is there, and a second scan of it shows everything again. Items that already lie where their condition is kept are at the bottom, under ${g.w('Set aside with a condition')}.</p>

${g.part(null, 'Put parts into a device')}
${g.steps([
    html`Open ${g.w('Parts and software')}. ${g.w('Install parts')} is chosen.`,
    html`Scan the device. If a row appears instead, tap ${g.w('This is the device')} in it.`,
    'Scan the parts, one after the other. The device can also be scanned after them.',
    html`Read the big button, for example ${g.w('Install {0} in {1}', 3, 'Laptop T14 (S/N 5CG123)')}, and tap it.`,
])}
<p>A client's machine is always a device. So is a piece that has parts or software in it, or whose category can have software. After booking, the device stays for more parts. The next piece with a number is then either a part or the next device, and the row asks which. After 10 minutes without a scan the device is gone.</p>
<p>The ${g.see('software', g.w('Software'))} on the device is below its name. It is saved at once and is no row of the list. The Terminal only shows it.</p>

${g.part(null, 'Take parts out')}
${g.steps([
    html`Open ${g.w('Parts and software')} and tap ${g.w('Take Out')}.`,
    html`Scan the parts. Or scan the device and tap ${g.w('Take Out')} beside each part in its list.`,
    html`Choose ${g.w('Back in stock')} or ${g.w('Needs a check')}, as in ${g.w('Check In')}, and tap the big button.`,
])}
<p>What an Admin set to be chosen at first for ${g.w('Check In')} is chosen at first here too.</p>
<p>This is also possible while the module ${g.see('installed-parts', g.w('Installed Parts'))} is off, as long as something is still installed.</p>

${g.part(null, 'What is not in the list')}
<p>Some scans do not fit, such as an item that is already checked out, a kit or an unknown code. They are named below the list under ${g.w('Not in the list')}, with the reason. The other items can be booked, and the names stay there afterwards. The cross removes one.</p>
<p>${g.w('Details')} opens the card of an item over the list. ${g.w('Back to {0}', 'Check Out')} or the next scan leads back to it.</p>`,
    },
};
