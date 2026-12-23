// An empty page for the browser scripts, for scripts.test.mjs and item-window-scripts.test.mjs.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Loads scripts of wwwroot/js into an empty page. Every element exists and has the given value; elements: those given whole.
export function load(scripts, values = {}, elements = {}) {
    const element = id => elements[id] ?? ({ value: values[id] ?? '', dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {} });
    const page = { console, setTimeout, clearTimeout, URL, location: { search: '' }, APP_LOCALE: 'en', t: text => text, tn: (n, one, many) => many };
    page.window = page;
    page.addEventListener = () => {};
    page.document = { addEventListener() {}, getElementById: element, querySelectorAll: () => [], querySelector: () => null };
    vm.createContext(page);
    for (const name of scripts)
        vm.runInContext(readFileSync(new URL(`../../src/InventoryStore.App/wwwroot/js/${name}`, import.meta.url), 'utf8'), page);
    return page;
}
