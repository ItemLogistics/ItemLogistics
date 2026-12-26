/** The button "Own number" under the SKU field; hasSku: the item has one, and none is offered. */
declare function ownItemNumber(box: HTMLElement, sku: HTMLInputElement, category: HTMLSelectElement, hasSku: boolean): OwnNumber;
/** The choice of the template for the number of a new client. */
declare function ownClientNumber(select: HTMLSelectElement, number: HTMLInputElement, isNew: boolean): OwnNumber;

/** The fields of a form: a listener is added once and calls what the last opening of the form put here; null: nothing. */
interface OwnNumberField extends HTMLInputElement {
    _ownTyped?: (() => void) | null;
}
interface OwnNumberCategory extends HTMLSelectElement {
    _ownCategory?: (() => void) | null;
}
interface OwnNumberSelect extends HTMLSelectElement {
    _ownChosen?: (() => void) | null;
}
