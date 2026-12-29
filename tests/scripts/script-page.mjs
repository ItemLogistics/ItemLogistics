// An empty page for the browser scripts, for scripts.test.mjs and item-window-scripts.test.mjs.
import vm from 'node:vm';
import { webText } from '../../server/test/web-files.ts';

// A file by its name under the web root, such as js/site.js: its path, and what the server sends for it
export { browserScripts, isBrowserScript, webBytes, webPath, webText } from '../../server/test/web-files.ts';

// The item window and the edit window in the order of the page (pages/layout/tail.ts)
export const ITEM_WINDOW = ['client-pick.js', 'kept-client.js', 'item-level.js', 'check-in-undo.js', 'write-off.js', 'inventory-book.js', 'inventory-edit.js', 'inventory-detail.js', 'item-panel.js'];

// Loads scripts by their names under /js/ into an empty page. Every element exists and has the given value; elements: those given whole.
export function load(scripts, values = {}, elements = {}) {
    const element = id => elements[id] ?? ({ value: values[id] ?? '', defaultValue: values[id] ?? '', dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, validity: { badInput: false }, closest: () => null, addEventListener() {},
        setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [] });
    const page = { console, performance, setTimeout, clearTimeout, URL, location: { search: '' }, APP_LOCALE: 'en', t: text => text, tn: (n, one, many) => many };
    page.window = page;
    page.addEventListener = () => {};
    page.document = { addEventListener() {}, getElementById: element, querySelectorAll: () => [], querySelector: () => null };
    vm.createContext(page);
    for (const name of scripts) run(page, name);
    return page;
}

// What site.js says about a quantity in a field, for a page that is made without site.js
export const { piecesFrom, noQuantity } = load(['site.js']);

// One more script in a page made by load()
export function run(page, name) { vm.runInContext(webText(`js/${name}`), page); }
