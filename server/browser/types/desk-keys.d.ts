/** The keys F2, F4 and F8 (#199). viewed: this item was drawn. */
declare var deskKeys: { viewed(item: ItemDetails): void };

/** The keys that lead to a booking of the item */
type DeskBookKey = 'F2' | 'F4';
type DeskKey = DeskBookKey | 'F8';
