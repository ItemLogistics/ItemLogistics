// The user guide in English, chapter "Categories and locations" (#200). What g has is in parts.ts.
import { html } from '../../../../pages/html.ts';
import type { ChapterText } from '../../parts.ts';

export const places: ChapterText<'places'> = {
    title: 'Categories and locations',
    categories: {
        title: 'Categories',
        body: (g) => html`
<p>Categories let you group items (e.g. Tools, Electronics, Safety) and filter the inventory list with one click. Each category can have an optional color for quick visual identification. Requires Admin or Manager role.</p>

${g.part(null, 'Assigning a category')}
<p>Select a category from the ${g.w('Category')} dropdown when creating or editing an item. Choose ${g.w('None')} to leave an item uncategorized.</p>

${g.part(null, 'Creating a category while adding an item')}
<p>On the ${g.w('Add Item')} form, click the <strong>+</strong> button next to the Category dropdown. A small form appears right there where you can enter a name and pick a color. Click ${g.w('Create')} - the new category is added to the dropdown and selected automatically. No need to leave the page.</p>

${g.part(null, 'Filtering by category')}
<p>On the Inventory page, use the ${g.w('All Categories')} dropdown in the search bar to filter the list to a single category. When a filter is active the item count below the table changes to <em>Showing X of Y items</em> with a ${g.w('Clear filters')} link to reset in one click.</p>
${g.note(html`Deleting a category sets all items in that category to ${g.w('None')} - it does not delete the items.`)}

${g.part(null, 'Assigning items to a category from Settings')}
<p>In ${g.path('Settings', 'Categories')}, each category row has a list icon button. Click it to open a panel showing all items currently in that category and a dropdown to add other items. Use ${g.w('Remove')} to take an item out of the category, or select from the dropdown and click ${g.w('Add')} to assign one. This lets you reorganize categories without opening each item individually.</p>`,
    },
    'manage-categories': {
        title: 'Managing Categories',
        body: (g) => html`
<p>Go to ${g.path('Settings', 'Categories')} (Admin or Manager). Here you can create, rename, recolor, delete categories, and manage which items belong to each category.</p>

${g.part(null, 'Creating a category')}
${g.steps([
    html`Click ${g.w('Add Category')}`,
    'Enter a name and choose a color from the swatch palette',
    html`Tick ${g.w('Items need a location')} if its items must not be saved without one`,
    html`Click ${g.w('Create')}`,
])}

${g.part(null, 'Editing and deleting')}
<p>Click the pencil icon on a category row to change its name, its color or the ${g.w('Items need a location')} box. After you tick that box, the app tells you how many items in the category have no location yet. Click the trash icon to delete it - items in that category become uncategorized but are not deleted.</p>

${g.part(null, 'Assigning items to a category')}
<p>Click the list icon on any category row to open the item panel. It shows all items currently in that category with a ${g.w('Remove')} button on each, and a dropdown to add other items to the category. Changes take effect immediately.</p>`,
    },
    tags: {
        title: 'Tags',
        body: (g) => html`
<p>Tags are short, free-form labels you can stick on an item, such as "fragile", "on loan", or "needs repair". Unlike a category (an item has one), an item can have as many tags as you want. Each tag is automatically given its own color, so the same tag looks the same everywhere it appears.</p>

${g.part(null, 'Adding tags to an item')}
<p>On the ${g.w('Add Item')} and ${g.w('Edit Item')} forms there is a ${g.w('Tags')} field. Start typing to pick from tags you already use, or type a new word and press <strong>Enter</strong> to create it on the spot. Click the small <strong>x</strong> on a tag to take it off the item. New tags are saved when you save the item.</p>

${g.part(null, 'Where tags show up')}
<p>Tags appear as small colored pills on an item's detail screen and on the Terminal screen. The Inventory search box also matches tags, so typing a tag name brings up every item that has it.</p>

${g.part(null, 'Managing tags from Settings')}
<p>Go to ${g.path('Settings', 'Tags')} to see every tag you have. From there you can add a tag, rename one, or delete one. You can also open a tag to see which items use it and add it to or remove it from items in one place. Requires Admin or Manager role.</p>
${g.note('Deleting a tag removes it from every item - it does not delete the items.')}`,
    },
    locations: {
        title: 'Locations',
        body: (g) => html`
<p>A location is a shelf, a container or a room (e.g. "Shelf A3", "Bin 12", "Office Closet"). When typing a location on the Add Item or Edit Item form, existing locations appear as suggestions. A new name creates the location. Upper and lower case do not matter: "shelf a3" becomes "Shelf A3" if that one exists.</p>
<p>Manage all locations in one place from ${g.path('Settings', 'Locations')}. See ${g.see('manage-locations')} for adding, renaming, deleting and item assignment. Each location can have a ${g.see('location-labels', 'label to scan')}.</p>

${g.part(null, 'Making the location required')}
<p>Tick ${g.w('Location required')} below the Location field to require one for a single item, or tick ${g.w('Items need a location')} in a category under ${g.path('Settings', 'Categories')} to require one for all its items. A red star then marks the field. The item cannot be saved or moved into the category without a location, and its location cannot be removed. Kits never need a location.</p>
<p>Items that already have no location can still be checked out and returned. You are asked for the location the next time you edit them. The CSV export does not include the ${g.w('Location required')} checkbox.</p>`,
    },
    'manage-locations': {
        title: 'Managing Locations',
        body: (g) => html`
<p>Go to ${g.path('Settings', 'Locations')} (Admin or Manager). The table lists every location, also empty ones, with the number of items that have their place there.</p>

${g.part(null, 'Adding a location')}
<p>Click ${g.w('Add Location')}, enter a name, then click ${g.w('Add')}. The location can stay empty. A location also appears here when somebody types a new one on an item.</p>

${g.part(null, 'Assigning items to a location')}
<p>Click the list icon on any location row to open the item panel. It shows all items currently at that location with a ${g.w('Remove')} button on each, plus a dropdown to add other items. Changes take effect immediately without a page reload.</p>

${g.part(null, 'Renaming a location')}
<p>Click the pencil icon on a location row, enter the new name, and click ${g.w('Rename')}. Every item at that location is updated at once, and the printed label stays valid.</p>
<p>If the new name already exists, the window says so and the button changes to ${g.w('Merge')}. The items of both are then together in the existing location. The other one is deleted, so replace its label.</p>

${g.part(null, 'Deleting a location')}
<p>Click the trash icon. The app first says how many items will have no location. The items remain in inventory, and the printed label stops working. If one of them ${g.see('locations', 'needs a location')}, nothing is deleted and the message names the items. If ${g.see('nested-locations', 'other locations are in it')}, the app also says how many: they are then in no other location and keep their items.</p>

${g.part('nested-locations', 'A location in another one')}
<p>A location can be in another one, for example a box on a shelf. Click ${g.w('Put into another location')} in its row, choose the place under ${g.w('Is in')}, and click ${g.w('Save')}. Choose ${g.w('Not in another location')} to take it out again. Its items go along: the app then shows them at "Box 7, on Shelf A", and the printed labels stay valid. The searches and the filters of the lists find what is in the box by the name of the shelf too. With a scanner, scan the ${g.see('location-labels', 'label of the box and then the one of the shelf')}. The table shows below each name where a location is, and how many other locations are in it.</p>
<p>A box can be in a box, but a location cannot be put into itself or into something that is already in it.</p>

${g.part('check-places', 'Check places')}
<p>A check place is a location where returned items wait until somebody has looked at them, for example "Workbench Returns". Until they are released they are not available, so nobody hands them out by mistake.</p>
<p><strong>Switch it on:</strong> turn on ${g.w('Check place')} in the row of the location. A check place cannot be the usual place of an item. If items have theirs there, a window asks for a new place for them first. A check place can be in another location, for example a crate for returns in the workshop, but nothing can be put into a check place.</p>
<p><strong>Put pieces in:</strong> in the scan window or on the ${g.see('terminal', g.w('Terminal'))}, scan the item, then the ${g.see('location-labels', 'label')} of the check place. The button offers what fits, for example ${g.w('Return from {0}, then into check', 'Anna Berger')}, or ${g.w('From the shelf into check')} for a piece that was not on loan. With more than one piece you enter how many. For a whole pile use ${g.see('scan-several')} with the label under ${g.w('Where to')}. The loan ends at that moment, and the message about the return says that the item is in check. Kits and consumables cannot go into check, but the reusable parts of a kit can.</p>
<p><strong>Release them:</strong> in the window of the item, or after scanning it, click ${g.w('OK, back to stock')} and put the piece back at its usual place. You can also scan the item, then the label of a shelf, and tap the button that starts with <strong>Check finished</strong>. The usual place stays the same, and the button names it; only an item without one gets the scanned shelf. To make the scanned shelf the usual place of all pieces, use ${g.see('scan-several')} and tap ${g.w('Move all pieces to {0} instead', '…')}. The button ${g.w('Move to {0}', '…')} changes only the usual place and does not release anything. If a piece is broken or gone, an Admin or Manager clicks ${g.w('Mark Lost')}. A release sends no message.</p>
<p><strong>How they count:</strong> pieces in check belong to the total quantity, but count neither as available nor as checked out. The item's window, the Dashboard and the reports Stock Levels and Take Inventory show their number as ${g.w('In check')}. The label of the check place shows what waits there.</p>
<p>While something is in check there, or was marked lost from there, the location cannot be deleted and the switch cannot be turned off. It can only be merged into another check place, and the pieces move along.</p>`,
    },
};
