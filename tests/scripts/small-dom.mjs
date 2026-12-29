// A small page for the browser scripts that write HTML and read it again: elements in a tree, made from markup. It knows what the parts
// of the item window use (item-modules.test.mjs), no more. How a page looks and what a browser does by itself is for tests/e2e.
import vm from 'node:vm';

const EMPTY = new Set(['input', 'img', 'br', 'hr']), INLINE = new Set(['a', 'b', 'i', 'span', 'strong']), SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", minus: '\u2212' };
const plain = text => text.replace(/&(\w+|#39);/g, (whole, name) => SIGNS[name] ?? whole);
const escaped = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dashed = name => 'data-' + name.replace(/[A-Z]/g, c => '-' + c.toLowerCase());

/** One of "div", "#id", ".class", "[name]", '[name="value"]', "[name^=value]", also joined: button.btn[data-id] */
function fits(el, selector) {
    const parts = selector.match(/^[\w-]+|#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) ?? [];
    if (parts.join('') !== selector) throw new Error(`selector ${selector}`);
    return parts.every(part => {
        if (part[0] === '#') return el.id === part.slice(1);
        if (part[0] === '.') return el.classList.contains(part.slice(1));
        if (part[0] !== '[') return el.tag === part;
        const [, name, sign, value] = part.match(/^\[([\w-]+)(?:(\^?=)"?([^"\]]*)"?)?\]$/), has = el.getAttribute(name);
        return has !== null && (!sign || (sign === '=' ? has === value : has.startsWith(value)));
    });
}

export class Element {
    constructor(page, tag) { Object.assign(this, { page, tag, attributes: new Map(), nodes: [], parentNode: null, on: {}, style: {} }); }
    get id() { return this.attributes.get('id') ?? ''; }
    get parentElement() { return this.parentNode; }
    get children() { return this.nodes.filter(node => node instanceof Element); }
    get firstElementChild() { return this.children[0] ?? null; }
    get firstChild() { return this.nodes[0] ?? null; }
    get isConnected() { return this === this.page.body || !!this.parentNode?.isConnected; }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    removeAttribute(name) { this.attributes.delete(name); }
    get className() { return this.attributes.get('class') ?? ''; }
    set className(names) { this.setAttribute('class', names); }
    get classList() {
        const names = () => new Set(this.className.split(/\s+/).filter(Boolean)), save = set => { this.className = [...set].join(' '); };
        const toggle = (name, on) => { const set = names(), now = on ?? !set.has(name); if (now) set.add(name); else set.delete(name); save(set); return now; };
        return { contains: name => names().has(name), toggle, add: (...all) => all.forEach(name => toggle(name, true)), remove: (...all) => all.forEach(name => toggle(name, false)) };
    }
    get dataset() {
        return new Proxy({}, { get: (_, name) => this.attributes.get(dashed(name)), set: (_, name, value) => { this.setAttribute(dashed(name), value); return true; } });
    }
    // What is typed, and until then what the markup says
    get value() { return this.typed ?? this.getAttribute('value') ?? ''; }
    set value(value) { this.typed = String(value); }
    get validity() { return { badInput: false }; }
    get max() { return this.getAttribute('max') ?? ''; }
    get textContent() { return this.nodes.map(node => (node instanceof Element ? node.textContent : node)).join(''); }
    set textContent(text) { this.nodes = text === '' ? [] : [String(text)]; }
    // The text a person reads: blanks as one, and one around whatever stands on a place of its own
    get said() {
        const read = el => el.nodes.map(node => (!(node instanceof Element) ? node : INLINE.has(node.tag) ? read(node) : ` ${read(node)} `)).join('');
        return read(this).replace(/\s+/g, ' ').trim();
    }
    get outerHTML() {
        const open = `<${this.tag}${[...this.attributes].map(([name, value]) => ` ${name}="${escaped(value)}"`).join('')}>`;
        return EMPTY.has(this.tag) ? open : `${open}${this.innerHTML}</${this.tag}>`;
    }
    get innerHTML() { return this.nodes.map(node => (node instanceof Element ? node.outerHTML : escaped(node))).join(''); }
    set innerHTML(markup) { this.nodes = []; this.write(markup); }
    write(markup) {
        let at = this;
        for (const [, comment, close, open, attributes, text] of String(markup).matchAll(/(<!--[\s\S]*?-->)|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[\w-]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*\/?>|([^<]+|<)/g)) {
            if (comment) continue;
            if (text !== undefined) { if (text === '<') throw new Error(`markup: ${markup}`); at.nodes.push(plain(text)); continue; }
            if (close) { if (at === this || at.tag !== close) throw new Error(`</${close}> in ${markup}`); at = at.parentNode; continue; }
            const el = new Element(this.page, open);
            for (const [, name, , a, b] of attributes.matchAll(/([\w-]+)(=(?:"([^"]*)"|'([^']*)'))?/g)) el.setAttribute(name, plain(a ?? b ?? ''));
            at.append(el);
            if (!EMPTY.has(open)) at = el;
        }
        if (at !== this) throw new Error(`<${at.tag}> stays open in ${markup}`);
    }
    append(...nodes) { for (const node of nodes) { if (node instanceof Element) { node.remove(); node.parentNode = this; } this.nodes.push(node); } }
    appendChild(node) { this.append(node); return node; }
    removeChild(node) { this.nodes = this.nodes.filter(one => one !== node); node.parentNode = null; return node; }
    remove() { this.parentNode?.removeChild(this); }
    replaceChildren(...nodes) { this.nodes = []; this.append(...nodes); }
    insertAdjacentHTML(where, markup) { if (where !== 'beforeend') throw new Error(where); this.write(markup); }
    get all() { return this.children.flatMap(child => [child, ...child.all]); }
    matches(selectors) {
        return selectors.split(',').some(selector => {
            const steps = selector.trim().split(/\s+/);
            if (!fits(this, steps.pop())) return false;
            for (let up = this.parentNode; steps.length && up; up = up.parentNode) if (fits(up, steps.at(-1))) steps.pop();
            return steps.length === 0;
        });
    }
    querySelectorAll(selector) { return this.all.filter(el => el.matches(selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }
    addEventListener(name, work) { (this.on[name] ??= []).push(work); }
    /** What happens to the element: on<name> of the markup and of a script, and who listens */
    tell(name, event = {}) {
        const written = this.getAttribute('on' + name);
        if (written) vm.runInContext(`(function () { ${written} })`, this.page).call(this);
        const e = { target: this, preventDefault() {}, ...event };
        this['on' + name]?.(e);
        for (const work of this.on[name] ?? []) work(e);
    }
    click() { if (!this.disabled) this.tell('click'); }
    scrollIntoView() {}
    focus() { this.page.document.activeElement = this; }
}

/** Gives a page of load() (script-page.mjs) a body with this markup. */
export function fill(page, markup) {
    page.body = new Element(page, 'body');
    Object.assign(page.document, { body: page.body, activeElement: page.body, createElement: tag => new Element(page, tag), createTextNode: text => String(text),
        getElementById: id => page.body.all.find(el => el.id === id) ?? null,
        querySelector: selector => page.body.querySelector(selector), querySelectorAll: selector => page.body.querySelectorAll(selector) });
    page.body.innerHTML = markup;
}
