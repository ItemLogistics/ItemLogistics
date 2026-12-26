// The windows the pages open over themselves: the frame around each, its body and its foot. The head with the name and the cross is
// windowHead in sheet.ts; the attributes with data-bs- are what Bootstrap opens and closes a window by.
import { attrs, html, type Html } from './html.ts';
import type { Attributes } from './parts.ts';

export interface WindowLook {
    readonly id: string;
    /** The id of its name, which screen readers say when it opens */
    readonly name: string;
    /** The classes of the window beside those every one has */
    readonly look?: string;
    /** scrollable: its body scrolls while head and foot stay; centered: in the middle of the page */
    readonly stands?: 'scrollable' | 'centered';
    /** As wide as a table needs it */
    readonly wide?: boolean;
    readonly more?: Attributes;
}

/** It lies over the window it was opened from. */
export const OVER_ANOTHER: Attributes = { style: 'z-index: 1070' };

export function popup({ id, name, look = 'il-win', stands, wide = false, more }: WindowLook, inside: Html): Html {
    const dialog = `modal-dialog${wide ? ' modal-xl' : ''}${stands === undefined ? '' : ` modal-dialog-${stands}`}`;
    return html`
<div${attrs({ class: `modal fade ${look}`.trimEnd(), id, tabindex: -1, 'aria-labelledby': name, ...more })}>
    <div class="${dialog}"><div class="modal-content">
        ${inside}
    </div></div>
</div>`;
}

export const popupBody = (inside: Html, more: Attributes = {}): Html => html`
        <div${attrs({ class: 'modal-body', ...more })}>${inside}</div>`;
export const popupFoot = (buttons: Html): Html => html`
        <div class="modal-footer">${buttons}</div>`;

/** Leaves the window and changes nothing. */
export const leave = (text: string): Html => html`<button type="button" class="btn il-btn" data-bs-dismiss="modal">${text}</button>`;
