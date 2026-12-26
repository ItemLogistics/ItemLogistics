// A page of real enough elements for the browser scripts that write into it, without a package: elements in a tree with
// classes, attributes, styles and listeners, found by simple selectors ('.item-row', 'time.js-dt[datetime]').
import vm from 'node:vm';
import { webText } from './script-page.mjs';

/** A style that knows whether display was hidden with !important, as the class of a row can say "display: ... !important" itself. */
const style = () => {
    let display = '', important = false;
    return { get display() { return display; }, set display(value) { display = value; important = false; }, get important() { return important; },
        setProperty(name, value, priority) { this[name] = value; important = name === 'display' && priority === 'important'; } };
};

function matches(element, selector) {
    const [, tag, rest] = /^([a-z]*)(.*)$/.exec(selector);
    return (tag === '' || element.tagName === tag.toUpperCase()) && [...rest.matchAll(/\.([\w-]+)|\[([\w-]+)\]/g)]
        .every(([, name, attribute]) => (name ? element.classList.contains(name) : element.getAttribute(attribute) !== null));
}

/** An element with these attributes and children; what a script asks for as a property (value, checked, options) is given in own. */
export function element(tag, { attributes = {}, own = {}, children = [] } = {}) {
    const given = { ...attributes }, listeners = {}, classes = () => (given.class ?? '').split(/\s+/).filter(Boolean);
    const change = names => { given.class = [...new Set(names)].join(' '); };
    const it = {
        tagName: tag.toUpperCase(), children: [], parentNode: null, style: style(), textContent: '', innerHTML: '',
        get id() { return given.id ?? ''; }, get className() { return given.class ?? ''; }, set className(value) { given.class = value; },
        classList: { contains: name => classes().includes(name), add: (...names) => change([...classes(), ...names]), remove: (...names) => change(classes().filter(name => !names.includes(name))) },
        getAttribute: name => given[name] ?? null, setAttribute(name, value) { given[name] = String(value); },
        appendChild(child) { child.parentNode = it; it.children.push(child); return child; }, append(...all) { all.forEach(child => it.appendChild(child)); },
        remove() { const all = it.parentNode?.children ?? []; if (all.includes(it)) all.splice(all.indexOf(it), 1); it.parentNode = null; },
        contains: other => { for (let at = other; at; at = at.parentNode) if (at === it) return true; return false; },
        closest(selector) { for (let at = it; at; at = at.parentNode) if (matches(at, selector)) return at; return null; },
        querySelectorAll: selector => it.children.flatMap(child => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]),
        querySelector: selector => it.querySelectorAll(selector)[0] ?? null,
        addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
        fire(type, event = {}) { (listeners[type] ?? []).forEach(listener => listener.call(it, { type, target: it, preventDefault() { this.defaultPrevented = true; }, ...event })); return it; },
    };
    Object.assign(it, own);
    children.forEach(child => it.appendChild(child));
    return it;
}

/** What is kept in the browser: a Storage that holds text only. */
export function storage(kept = {}) {
    return { kept, getItem: key => kept[key] ?? null, setItem(key, value) { kept[key] = String(value); }, removeItem(key) { delete kept[key]; } };
}

/** The scripts in a page with these elements in its body; fire() is an event of the document, page.fire() one of the window. */
export function elementPage(scripts, body = [], own = {}) {
    const html = element('html'), listeners = {}, content = html.appendChild(element('body', { children: body }));
    const all = at => [at, ...at.children.flatMap(all)];
    const document = Object.assign(element('document'), { documentElement: html, body: content, createElement: tag => element(tag),
        getElementById: id => all(html).find(one => one.id === id) ?? null, querySelectorAll: html.querySelectorAll, querySelector: html.querySelector });
    const page = { console, URL, URLSearchParams, Headers, Request, location: new URL('https://inventory.example/Inventory'), navigator: { onLine: true }, setTimeout, clearTimeout,
        APP_LOCALE: 'en', localStorage: storage(), sessionStorage: storage(), document,
        t: (text, ...values) => text.replace(/\{(\d+)\}/g, (whole, i) => values[i] ?? whole),
        addEventListener(type, listener) { (listeners[type] ??= []).push(listener); }, fire: type => (listeners[type] ?? []).forEach(listener => listener({ type })),
        ...own };
    page.window = page.self = page;
    page.top ??= page;
    vm.createContext(page);
    for (const name of scripts) vm.runInContext(webText(`js/${name}`), page);
    return page;
}
