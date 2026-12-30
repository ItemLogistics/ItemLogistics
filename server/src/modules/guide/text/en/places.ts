// The user guide in English, chapter "Categories and locations" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const places: ChapterText<'places'> = {
    title: 'Categories and locations',
    categories: {
        title: 'Categories',
        body: (g) => html`
<p>A category groups items that belong together, such as tools or cables. An item has one category or none. In the item it is shown in its color.</p>

${g.part(null, 'Showing one category')}
<p>Open ${g.w('Inventory')} and choose the category in the list ${g.w('All Categories')} above the items. The number of items beside it then counts only what is shown. ${g.w('Clear filters')} shows everything again.</p>

${g.part(null, 'Giving an item a category')}
<p>Admins and Managers choose it in the field ${g.w('Category')} when they ${g.see('adding-items', 'add')} or ${g.see('editing-items', 'edit')} an item.</p>
<p>If the category is missing, create it right there:</p>
${g.steps([
    html`Click the plus button beside the field.`,
    'Enter a name. A color can be chosen too.',
    html`Click ${g.w('Create')}. The new category is chosen at once.`,
])}
<p>To give many items the same category, use the settings, see ${g.see('manage-categories')}.</p>`,
    },
    'manage-categories': {
        title: 'Managing Categories',
        body: (g) => html`
<p>Admins and Managers look after all categories in one place: ${g.path('Settings', 'Categories')}.</p>

${g.part(null, 'Adding a category')}
${g.steps([
    html`Click ${g.w('Add Category')}.`,
    'Enter a name. Choose a color if wanted.',
    html`Tick ${g.w('Items need a location')} if no item of the category may be saved without one, see ${g.see('locations')}.`,
    html`Choose a ${g.w('Number template')} if new items are to get numbers of their own, see ${g.see('number-templates')}. The field is there while the module is on and has a template for items.`,
    html`Tick ${g.w('Its devices can have software')} for computers and the like, see ${g.see('software')}. The box is there while the module is on.`,
    html`Click ${g.w('Create')}.`,
])}

${g.part(null, 'Changing and deleting')}
<p>The buttons in the row of a category:</p>
<ul>
    <li>${g.w('Manage items')} (list) puts items into the category and takes them out.</li>
    <li>${g.w('Edit')} (pencil) changes the name, the color and the other fields. If items now need a location, the app says how many have none yet.</li>
    <li>${g.w('Delete')} (trash) removes the category. Its items stay and then have no category.</li>
</ul>

${g.part(null, 'Many items at once')}
${g.steps([
    html`Click ${g.w('Manage items')} in the row of the category.`,
    html`Choose an item under ${g.w('Add an item to this category')} and click ${g.w('Add')}.`,
    html`To take an item out, click ${g.w('Remove')} beside it under ${g.w('Currently in this category')}.`,
])}
<p>Each change is saved at once. If the item was in another category, it moves.</p>`,
    },
    tags: {
        title: 'Tags',
        body: (g) => html`
<p>Tags are short words on an item, such as "fragile" or "spare". An item has one category, but as many tags as needed. The search finds them. They are shown in the item and on the ${g.see('terminal', g.w('Terminal'))}.</p>

${g.part(null, 'Adding tags to an item')}
<p>Admins and Managers find the field ${g.w('Tags')} for a new item under ${g.w('More details')}, for an existing one under ${g.w('Edit')} on the tab ${g.w('Details')}.</p>
${g.steps([
    'Type the word. Tags that exist are suggested.',
    html`Click a suggestion or press <kbd>Enter</kbd>. A new word becomes a new tag.`,
    'Save the item.',
])}
<p>The small cross on a tag takes it off the item. The app gives each tag its color.</p>

${g.part(null, 'Managing all tags')}
<p>Admins and Managers see all tags under ${g.path('Settings', 'Tags')}. ${g.w('Add Tag')} creates one. In the row of a tag, ${g.w('Manage items')} (list) gives the tag to items and takes it off them. ${g.w('Rename')} (pencil) changes the word everywhere, and ${g.w('Delete')} (trash) takes the tag off all items. The items stay.</p>`,
    },
    locations: {
        title: 'Locations',
        body: (g) => html`
<p>A location is the place where an item belongs, for example a shelf, a box or a room. This usual place stays the same, even while pieces are out.</p>

${g.part(null, 'Giving an item a location')}
<p>Admins and Managers enter it in the field ${g.w('Location')} when they ${g.see('adding-items', 'add')} or ${g.see('editing-items', 'edit')} an item. Known locations are suggested while typing. A new name creates the location. Capital letters do not matter: "shelf a3" is the same as "Shelf A3".</p>
<p>It is faster with a scanner: scan the item, then the ${g.see('location-labels', 'label of the shelf')}, and click ${g.w('Move to {0}', 'Shelf A3')}. Staff can do this too.</p>
<p>All locations are looked after in the settings, see ${g.see('manage-locations')}.</p>

${g.part(null, 'Making the location required')}
<ul>
    <li><strong>For one item:</strong> tick ${g.w('Location required')} when adding or editing it.</li>
    <li><strong>For all items of a category:</strong> tick ${g.w('Items need a location')} in the category under ${g.path('Settings', 'Categories')}.</li>
</ul>
<p>A star then marks the field, and the item cannot be saved without a location. This does not apply to kits.</p>
<p>Items that have no location yet can still be checked out and returned. The app asks for the location the next time they are edited.</p>`,
    },
    'manage-locations': {
        title: 'Managing Locations',
        body: (g) => html`
<p>Admins and Managers look after all locations under ${g.path('Settings', 'Locations')}. The table shows how many items have their place in each one.</p>

${g.part(null, 'Adding a location')}
<p>Click ${g.w('Add Location')}, enter the name and click ${g.w('Add')}. The location may stay empty.</p>

${g.part(null, 'Changing a location')}
<p>The buttons in the row of a location:</p>
<ul>
    <li>${g.w('Manage items')} (list) shows the items here. Choose an item and click ${g.w('Add')} to put it here, or click ${g.w('Remove')} to take one out. Each change is saved at once.</li>
    <li>${g.w('Print label')} (printer) prints the ${g.see('location-labels', 'label to scan')}. The button is there while the modules ${g.w('Reports')} and ${g.w('Labels')} are on.</li>
    <li>${g.w('Rename')} (pencil) changes the name for all items. The printed label stays valid.</li>
    <li>${g.w('Put into another location')} (arrow pointing down into a box) puts a box on a shelf, see ${g.see('nested-locations')}.</li>
    <li>${g.w('Delete')} (trash) removes the location.</li>
</ul>

${g.part(null, 'Turning two locations into one')}
<p>Click ${g.w('Rename')} and enter the name of the other location. The button then says ${g.w('Merge')}. The items of both are together in the other location. The renamed one is gone, and its label no longer works.</p>

${g.part(null, 'Deleting a location')}
<p>Before it deletes, the app says how many items will have no location. The items stay in the inventory. The label no longer works, and locations inside this one stay but are in no other one.</p>
<p>A location cannot be deleted while an item in it ${g.see('locations', 'needs a location')}. The message names the items.</p>

${g.part('nested-locations', 'A location in another one')}
<p>A location can be inside another one, for example a box on a shelf. When the box moves, everything in it moves along.</p>
${g.steps([
    html`Click ${g.w('Put into another location')} in the row of the box.`,
    html`Choose the shelf under ${g.w('Is in')}. ${g.w('Not in another location')} takes the box out again.`,
    html`Click ${g.w('Save')}.`,
])}
<p>It also works with a scanner: scan the label of the box, then the ${g.see('location-labels', 'label of the shelf')}, and click ${g.w('Move to {0}', 'Shelf A')}. Staff can do this too.</p>
<p>The items are then shown at "Box 7, on Shelf A". A search for the shelf also finds what is in the box. The labels stay valid.</p>

${g.part('check-places', 'Check places')}
<p>At a check place, returned pieces wait until somebody has looked at them. Until then they are not available, so nobody hands out something broken. Only reusable items can go into check, also as parts of a kit. Staff can put pieces into check and release them too.</p>
<p><strong>Set it up:</strong> Admins and Managers turn on ${g.w('Check place')} in the row of the location. It cannot be the usual place of an item. If items have their place there, a window asks for a new one. A location with others inside it cannot become a check place.</p>
<p><strong>Put a piece into check:</strong></p>
${g.steps([
    html`Scan the item, in the scan window or on the ${g.see('terminal', g.w('Terminal'))}.`,
    html`Scan the ${g.see('location-labels', 'label')} of the check place.`,
    'Enter the number of pieces if there is more than one.',
    html`Click the button. It says what happens, for example ${g.w('Return from {0}, then into check', 'Anna Berger')} or ${g.w('From the shelf into check')}.`,
])}
<p>If several people have the item, click ${g.w('Choose in the list')} and choose whose piece it is. Then click ${g.w('Put {0} into check at {1}', '1', 'Workbench')}.</p>
<p>The loan ends as soon as the piece is in check. For a whole pile use ${g.see('scan-several')} and scan the label of the check place under ${g.w('Where to')}, or use the view ${g.see('scan-tasks', g.w('Check In'))}.</p>
<p><strong>Release a piece:</strong></p>
${g.steps([
    'Open the item or scan it.',
    html`Click ${g.w('OK, back to stock')}.`,
    'Put the piece back at its usual place.',
])}
<p>Or scan the item and then the label of a shelf. The button then says, for example, ${g.w('Check finished. Usual place stays {0}', 'Shelf A3')}. For many pieces in a row there is the view ${g.see('scan-tasks', g.w('Review'))}. If the piece is missing, an Admin or Manager clicks ${g.w('Mark Lost')}. If it is broken, leave it there and give it a ${g.see('conditions', 'condition')}, or write it off, see ${g.see('broken-pieces')}.</p>
${g.note(html`${g.w('Move to {0}', 'Shelf A3')} only changes the usual place. It does not release anything.`)}
<p><strong>How the pieces count:</strong> they belong to the total, but are neither available nor checked out. The item, the overview and the reports show them as ${g.w('In check')}. The label of the check place, when scanned, shows what waits there.</p>
<p>While something is in check at a check place, or was marked as lost from there, it cannot be deleted or turned off. During that time it can only be merged with another check place.</p>`,
    },
};
