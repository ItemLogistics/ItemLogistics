// The desk field (#199): one field to scan or type into on every page of a signed-in visitor. desk-field.js shows the hits in
// #desk-list and the line under them, desk-scan.js decides which keys go into the field and opens what was found. On /Inventory it
// is the search of the list too, and holds the text of the address (?q=). keptClient() is the place of "For: ...", the client who
// is kept for everything booked next, for the roles that may book; kept-client.js fills it.
import type { PageContext } from '../context.ts';
import { attrs, html, type Html } from '../html.ts';
import { clientKeepKey, frameFlags } from './flags.ts';

export function deskField(ctx: PageContext, search: string | null): Html {
    const { t } = ctx.texts;
    return html`<div class="desk-field" role="search">
                    <i class="bi bi-upc-scan" aria-hidden="true"></i>
                    <input type="search" id="desk-q"${attrs({ value: search })} placeholder="${t('Search or scan')}" aria-label="${t('Search or scan')}" role="combobox" aria-expanded="false"
                           aria-controls="desk-list" aria-autocomplete="list" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
                    <span id="desk-said" class="visually-hidden" role="status"></span>
                    <div id="desk-hits" hidden>
                        <ul id="desk-list" role="listbox" aria-label="${t('Hits')}"></ul>
                        <div id="desk-note"></div>
                    </div>
                    <button type="button" class="desk-btn" onclick="quickScan()" title="${t('Open Camera')}"><i class="bi bi-camera"></i> <span>${t('Open Camera')}</span></button>
                    ${frameFlags(ctx).canBookList ? html`
                    <button type="button" class="desk-btn desk-several" onclick="scanSeveralNow()" title="${t('Scan several')}"><i class="bi bi-list-check"></i> <span>${t('Scan several')}</span></button>` : ''}
                </div>`;
}

export const keptClient = (ctx: PageContext): Html | string => (ctx.shell.user !== null && frameFlags(ctx).canBookList
    ? html`
            <div id="desk-for" data-keep="${clientKeepKey(ctx.shell.user.account)}"></div>` : '');
