// The small parts that repeat on the pages and in their windows (window.ts): the places the scripts fill, the fields of a form, a
// switch, what stands there while something loads, and the messages. What carries an on* handler is written whole where it is used: a
// handler takes no value but a number (test/pages-lint.test.ts).
import { attrs, html, type Html } from './html.ts';

export type Attributes = Parameters<typeof attrs>[0];

const classes = (...names: readonly (string | false | undefined)[]): string => names.filter(Boolean).join(' ');

/** An empty place a script fills, on lines of its own or within one. */
export const slot = (id: string, look?: string, more: Attributes = {}): Html => html`<div${attrs({ id, class: look, ...more })}></div>`;
export const slotInline = (id: string, look?: string): Html => html`<span${attrs({ id, class: look })}></span>`;

/** A value the scripts keep in the form. */
export const kept = (id: string, value?: string): Html => html`<input${attrs({ type: 'hidden', id, value })} />`;

/** What a script says about a form: it gives the message its colour (site.js fillAlert). */
export const message = (id: string): Html => slot(id, 'alert d-none mb-3', { role: 'alert' });
/** What went wrong, always in the colour of an error. */
export const failure = (id: string): Html => slot(id, 'alert alert-danger d-none');

/** What came of the last step, until it is closed. close: the name of the cross for screen readers. */
export const notice = (tone: string, text: string, close?: string): Html => html`
    <div class="alert alert-${tone} alert-dismissible fade show">
        ${text}
        <button${attrs({ type: 'button', class: 'btn-close', 'data-bs-dismiss': 'alert', 'aria-label': close })}></button>
    </div>`;

interface Wait {
    /** The space above and below, from 1 to 5 */
    readonly room?: number;
    /** Only shown once a script asks for something */
    readonly later?: boolean;
    readonly text?: string;
}

/** The turning circle in the place of what is still on its way. */
export const waiting = (id: string, { room = 4, later = false, text }: Wait = {}): Html => html`
    <div id="${id}" class="${classes('text-center', `py-${room}`, later && 'd-none')}"><div class="spinner-border text-primary" role="status"></div>${text === undefined ? '' : html`
        <div class="mt-2 text-muted small">${text}</div>`}
    </div>`;

/** The name of a field that must be filled, and one with a remark behind it. */
export const needed = (name: string): Html => html`${name} <span class="text-danger">*</span>`;
export const remarked = (name: string, remark: string): Html => html`${name} <span class="text-muted">${remark}</span>`;

interface FieldPlace {
    /** Its width in the grid of the form */
    readonly width?: 'full' | 'half';
    /** The id of the whole field, for a script that shows and hides it */
    readonly id?: string;
    readonly labelId?: string;
    readonly hidden?: boolean;
    readonly more?: Attributes;
}

const box = ({ width, id, hidden, more }: FieldPlace, inside: Html): Html =>
    html`<div${attrs({ class: classes('il-f', width && `il-${width}`, hidden && 'd-none'), id, ...more })}>${inside}</div>
    `;

/** A field of a form: its name, and below it what is typed or chosen (control: the id of that). */
export const field = (control: string, name: string | Html, inside: Html, place: FieldPlace = {}): Html => box(place, html`
        <label${attrs({ for: control, id: place.labelId })}>${name}</label>
        ${inside}
    `);
/** The same for what is no single control: a list of tags, a row of colours. */
export const group = (name: string | Html, inside: Html, place: FieldPlace = {}): Html => box(place, html`
        <span class="il-label">${name}</span>
        ${inside}
    `);

export const input = (id: string, type: string, more: Attributes = {}): Html => html`<input${attrs({ type, id, class: 'form-control', ...more })} />`;
export const textarea = (id: string, rows: number, more: Attributes = {}): Html => html`<textarea${attrs({ id, class: 'form-control', rows, ...more })}></textarea>`;

interface TickLook {
    /** Drawn as a switch */
    readonly asSwitch?: boolean;
    /** Classes of the line */
    readonly look?: string;
    /** Of the box itself: what a form sends */
    readonly more?: Attributes;
    readonly below?: Html;
}

/** A box to tick with its text. */
export const tick = (id: string, text: string, { asSwitch = false, look, more, below }: TickLook = {}): Html => html`
    <div class="${classes('form-check', asSwitch && 'form-switch', look)}">
        <input${attrs({ class: 'form-check-input', type: 'checkbox', id, ...more })} />
        <label class="form-check-label" for="${id}">${text}</label>${below ?? ''}
    </div>`;

/** The picture of the camera while a code is scanned (barcode-scanner.js), name: how its ids start. */
export const cameraView = (name: string): Html => html`<div id="${name}-viewport" class="scanner-viewport"><video id="${name}-video" autoplay muted playsinline></video></div>`;
/** Without a live picture the camera of the phone takes one. */
export const photo = (id: string): Html => html`<input type="file" id="${id}" accept="image/*" capture="environment" class="d-none" />`;
