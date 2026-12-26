/** The button "Own number" under the SKU field; hasSku: the item has one, and none is offered. */
declare function ownItemNumber(box: HTMLElement, sku: HTMLInputElement, category: HTMLSelectElement, hasSku: boolean): OwnNumber;
/** The choice of the template for the number of a new client. */
declare function ownClientNumber(select: HTMLSelectElement, number: HTMLInputElement, isNew: boolean): OwnNumber;
