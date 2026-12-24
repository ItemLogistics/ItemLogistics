// An empty page for the browser scripts, for scripts.test.mjs and item-window-scripts.test.mjs.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { moduleScripts, webFile } from '../../server/src/pages/module-scripts.ts';

const WEBROOT = fileURLToPath(new URL('../../server/wwwroot', import.meta.url)), MODULE_SCRIPTS = moduleScripts(WEBROOT);
// The path of a file by its name under the web root, such as js/site.js; the scripts of one module are in its folder.
export const webPath = name => webFile(WEBROOT, MODULE_SCRIPTS, name);

// The item window and the edit window in the order of the page (pages/layout/tail.ts)
export const ITEM_WINDOW = ['client-pick.js', 'kept-client.js', 'item-level.js', 'check-in-undo.js', 'inventory-book.js', 'inventory-edit.js', 'inventory-detail.js', 'item-panel.js'];

// Loads scripts by their names under /js/ into an empty page. Every element exists and has the given value; elements: those given whole.
export function load(scripts, values = {}, elements = {}) {
    const element = id => elements[id] ?? ({ value: values[id] ?? '', defaultValue: values[id] ?? '', dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {},
        setAttribute() {}, removeAttribute() {}, querySelectorAll: () => [] });
    const page = { console, performance, setTimeout, clearTimeout, URL, location: { search: '' }, APP_LOCALE: 'en', t: text => text, tn: (n, one, many) => many };
    page.window = page;
    page.addEventListener = () => {};
    page.document = { addEventListener() {}, getElementById: element, querySelectorAll: () => [], querySelector: () => null };
    vm.createContext(page);
    for (const name of scripts) run(page, name);
    return page;
}

// One more script in a page made by load()
export function run(page, name) { vm.runInContext(readFileSync(webPath(`js/${name}`), 'utf8'), page); }
