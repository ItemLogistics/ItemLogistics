// The rules every page template keeps (#65), read from the source of server/src/pages and of the
// modules' views (modules/*/view.ts, since step 8g; every file of modules/*/view/, since step 9; every file of
// modules/settings/, since step 11, and of modules/guide/, the text of the user guide, and the parts of that page in the folders of the modules, tab.ts and panel.ts), and raw() from
// all of server/src:
// 1. raw( only in pages/html.ts, so every piece of markup that is not escaped comes from its helpers.
// 2. Every attribute value that holds a ${...} is quoted.
// 3. No ${ inside an on* handler but num(...).
// 4. No ${ inside a <script> body but jsonData(...), which writes the whole block.
// 5. An href, src or action that starts with a value takes it through localUrl() or the asset versions; the one
//    external address is the update link's release address, written as .NET wrote it; serverUrl() is the app's own, favicon() and guidePicture() are asset versions (pages/accent.ts, pages/assets.ts). A value after literal text, or
//    whatever follows such a first value, needs a literal start that keeps the address on this site.
// 6. No src or href to an http(s) literal (also in internet-hosts.test.ts), but the links of FOLLOWED: pages of others that
//    a visitor opens by a click, in a tab of its own.
// Rules 2, 3 and 5 read the attributes as a browser does: in double, single or no quotes, with or without spaces at =.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { isBrowserScript } from './web-files.ts';

const SRC = new URL('../src/', import.meta.url).pathname;
const PAGES = join(SRC, 'pages');

function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []).filter((path) => !isBrowserScript(path));
}
const read = (dir: string) => files(dir).map((file) => ({ file: relative(SRC, file), text: readFileSync(file, 'utf8') }));
const MODULES = join(SRC, 'modules');
const WHOLE = ['settings', 'guide'];
const views = readdirSync(MODULES, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    // A tab of the Settings page has its markup and its handlers in one file; the user guide is markup in every folder
    if (WHOLE.includes(e.name)) return files(join(MODULES, e.name));
    const [file, folder] = [join(MODULES, e.name, 'view.ts'), join(MODULES, e.name, 'view')];
    return [...(existsSync(file) ? [file] : []), ...(existsSync(folder) ? files(folder) : []), ...files(join(MODULES, e.name)).filter((f) => /\/(?:tab|panel)\.ts$/.test(f))];
}).map((file) => ({ file: relative(SRC, file), text: readFileSync(file, 'utf8') }));
const pages = [...read(PAGES), ...views, ...read(join(SRC, 'signin', 'pages'))];

/** The template literals of a source: the text between html` and its closing backtick, nested ones included. */
function templates(text: string): string[] {
    const out: string[] = [];
    for (const m of text.matchAll(/\bhtml`/g)) {
        let depth = 0, i = m.index + 5;
        for (; i < text.length; i++) {
            if (text[i] === '\\') { i++; continue; }
            if (text.startsWith('${', i)) { depth++; i++; continue; }
            if (text[i] === '}' && depth > 0) { depth--; continue; }
            if (text[i] === '`' && depth === 0) break;
        }
        out.push(text.slice(m.index + 5, i));
    }
    return out;
}

/** The index just past the ${...} that starts at i, its braces counted. */
function pastValue(t: string, i: number): number {
    let depth = 0;
    for (; i < t.length; i++) {
        if (t[i] === '\\') { i++; continue; }
        if (t[i] === '{') depth++;
        else if (t[i] === '}' && --depth === 0) return i + 1;
    }
    return t.length;
}

interface Attribute { readonly name: string; readonly quote: string; readonly value: string; readonly text: string }

/**
 * The attributes in the tags of a template, as a browser reads them: a name, then = with or without spaces around it,
 * then a value in double or single quotes or without quotes; a ${...} inside a value is skipped whole. The text of a
 * ${...} between tags is skipped (a nested template is read on its own), and so is the body of a script or style.
 */
function attributes(t: string): Attribute[] {
    const out: Attribute[] = [];
    let i = 0;
    while (i < t.length) {
        if (t.startsWith('${', i)) { i = pastValue(t, i); continue; }
        const tag = t.slice(i, i + 40).match(/^<([A-Za-z][^\s/>$]*)/);
        if (tag === null) { i++; continue; }
        i += tag[0].length;
        for (;;) {
            while (i < t.length && /[\s/]/.test(t[i]!)) i++;
            if (i >= t.length || t[i] === '>') { i++; break; }
            if (t.startsWith('${', i)) { i = pastValue(t, i); continue; }
            const start = i;
            while (i < t.length && /[^\s=>/"'`]/.test(t[i]!) && !t.startsWith('${', i)) i++;
            if (i === start) { i++; continue; }
            const name = t.slice(start, i).toLowerCase();
            let j = i;
            while (/\s/.test(t[j] ?? '')) j++;
            if (t[j] !== '=') continue;
            j++;
            while (/\s/.test(t[j] ?? '')) j++;
            const quote = t[j] === '"' || t[j] === "'" ? t[j]! : '';
            const from = quote === '' ? j : j + 1;
            let k = from;
            while (k < t.length) {
                if (t.startsWith('${', k)) { k = pastValue(t, k); continue; }
                if (quote === '' ? /[\s>]/.test(t[k]!) : t[k] === quote) break;
                k++;
            }
            out.push({ name, quote, value: t.slice(from, k), text: t.slice(start, k + 1).slice(0, 60) });
            i = quote === '' ? k : k + 1;
        }
        const end = /^(script|style)$/i.test(tag[1]!) ? t.slice(i).search(new RegExp(`</${tag[1]}`, 'i')) : -1;
        if (end !== -1) i += end;
    }
    return out;
}

/** The literal texts and the ${...} values of an attribute value, in order. */
function parts(value: string): { value: boolean; text: string }[] {
    const out: { value: boolean; text: string }[] = [];
    let i = 0;
    while (i < value.length) {
        const at = value.indexOf('${', i);
        if (at !== i) {
            const to = at === -1 ? value.length : at;
            out.push({ value: false, text: value.slice(i, to) });
            i = to;
            continue;
        }
        const to = pastValue(value, i);
        out.push({ value: true, text: value.slice(i, to) });
        i = to;
    }
    return out;
}

/** Whether the ${...} is one call of the function, its argument list closing at the end: ${name(...)}. */
function wholeCall(value: string, name: string): boolean {
    const open = '${' + name + '(';
    if (!value.startsWith(open) || !value.endsWith(')}')) return false;
    let depth = 0;
    for (let i = open.length - 1; i < value.length - 1; i++) {
        if (value[i] === '(') depth++;
        else if (value[i] === ')' && --depth === 0) return i === value.length - 2;
    }
    return false;
}

// Each rule over one template (rules 2 to 5) or one source (rule 6): what it finds. The tests below and the self-check
// call these same functions.
const unquotedValues = (t: string): string[] => attributes(t).filter((a) => a.quote === '' && a.value.includes('${')).map((a) => a.text);
const handlerValues = (t: string): string[] => attributes(t)
    .filter((a) => a.name.startsWith('on') && parts(a.value).some((p) => p.value && !wholeCall(p.text, 'num'))).map((a) => a.text);
const scriptValues = (t: string): string[] => [...t.matchAll(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/script>/gi)]
    .filter((m) => m[1]!.includes('${')).map((m) => m[0].slice(0, 60));
// An address that starts with a value takes it through localUrl() or the asset versions (a literal path), or is
// an address of the app itself from serverUrl() (lib/local-address.ts). Whatever follows must start with a fixed part of this site, as must an address that starts with literal
// text: a path with its first segment ("/language/${code}"), a query or a fragment. "/${x}" could become
// "//other.example", and so could "${localUrl(a)}${b}" when localUrl() gives "" for an address of another site.
const FROM_VALUE = (p: string): boolean => wholeCall(p, 'localUrl') || wholeCall(p, 'serverUrl') || wholeCall(p, 'favicon') || wholeCall(p, 'guidePicture') || /^\$\{(?:a|ctx\.assets)\.asset\('[^'\\]*'\)\}$/.test(p);
const FIXED_START = /^(?:\/[A-Za-z0-9_.~-]|[?#])/;
function address(value: string): boolean {
    const [first, next] = parts(value);
    if (first === undefined) return true;
    if (!first.value) return FIXED_START.test(first.text);
    return FROM_VALUE(first.text) && (next === undefined || (!next.value && FIXED_START.test(next.text)));
}
const addressValues = (t: string): string[] => attributes(t)
    .filter((a) => ['href', 'src', 'action'].includes(a.name) && a.value.includes('${') && !address(a.value)).map((a) => a.text);
// Links of the Settings page that open in a tab of their own: the project behind the push messages (tab "Notifications"), the
// terms of Let's Encrypt (tab "Network") and the addresses of this project (tab "App Info")
const GITHUB = 'https://github.com/ItemLogistics/ItemLogistics';
const FOLLOWED = ['https://ntfy.sh', 'https://letsencrypt.org/repository/', GITHUB, `${GITHUB}/releases`, `${GITHUB}/issues/new/choose`,
    `${GITHUB}/blob/master/LICENSE`, `${GITHUB}/blob/master/NOTICES.md`, 'https://forgejo.skyfar.de/SkyfaR/ItemLogistics'];
const followed = new RegExp(`<a href=(["'])(?:${FOLLOWED.map((url) => url.replaceAll('.', '\\.')).join('|')})\\1 target=\\1_blank\\1`, 'g');
const internetAddresses = (text: string): string[] =>
    [...text.replace(followed, '').matchAll(/\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\//gi)].map((m) => m[0]);

const problems = (check: (template: string) => string[]): string[] =>
    pages.flatMap(({ file, text }) => templates(text).flatMap((t) => check(t).map((found) => `${file}: ${found}`)));

test('the templates are read, and each address and handler in them is read as an attribute', () => {
    assert.ok(pages.some((p) => p.file === 'pages/layout/nav.ts'));
    assert.deepEqual(views.map((v) => v.file).filter((file) => !WHOLE.some((name) => file.startsWith(`modules/${name}/`))).sort(), [
        'modules/audit/panel.ts', 'modules/clients/view.ts', 'modules/cost/panel.ts', ...['chips', 'figures', 'page', 'parts', 'side', 'todo'].map((name) => `modules/dashboard/view/${name}.ts`), 'modules/email/panel.ts', 'modules/forecast/panel.ts',
        ...['add-window', 'filters', 'page', 'table', 'windows'].map((name) => `modules/inventory/view/${name}.ts`), 'modules/lookup/panel.ts',
        'modules/maintenance/panel.ts', 'modules/maintenance/vendors/tab.ts', 'modules/numbers/tab.ts', 'modules/orders/view.ts', 'modules/orders/view/window.ts', 'modules/public-api/panel.ts', 'modules/public-view/view.ts',
        ...['activity', 'audit', 'barcodes', 'checkouts', 'expiry', 'inventory', 'jobs', 'kits', 'lost', 'maintenance', 'marks', 'money', 'page', 'pagers',
            'pieces', 'reconcile', 'software', 'stock'].map((name) => `modules/reports/view/${name}.ts`), 'modules/scan-views/view.ts', 'modules/sds/panel.ts', 'modules/services/view.ts', 'modules/software/view.ts', 'modules/terminal/view.ts', 'modules/webhooks/panel.ts']);
    assert.ok(['index', 'nav', 'users-view'].every((name) => views.some((v) => v.file === `modules/settings/${name}.ts`)));
    assert.ok(['parts', 'text/en/start', 'text/de/start'].every((name) => views.some((v) => v.file === `modules/guide/${name}.ts`)));
    const all = pages.flatMap(({ text }) => templates(text));
    // The literal text of a template, its ${...} taken out (a nested template is in the list on its own)
    const literal = (t: string): string => parts(t).filter((p) => !p.value).map((p) => p.text).join('');
    const written = (names: RegExp) => all.reduce((n, t) => n + [...literal(t).matchAll(names)].length, 0);
    const read = (names: RegExp) => all.reduce((n, t) => n + attributes(t).filter((a) => names.test(a.name)).length, 0);
    assert.equal(read(/^(?:href|src|action)$/), written(/\s(?:href|src|action)\s*=/gi));
    assert.equal(read(/^on[a-z]+$/), written(/\son[a-z]+\s*=/gi));
    assert.ok(read(/^(?:href|src)$/) > 40);
    assert.equal(pages.flatMap(({ file, text }) => (file === 'pages/layout/item-detail.ts' ? templates(text) : []))
        .filter((t) => t.includes('itemDetailModal')).length, 1);
});

test('1: raw( only in pages/html.ts', () => {
    const found = read(SRC).filter(({ file, text }) => file !== 'pages/html.ts' && /\braw\s*\(|\braw\b[^;]*from 'hono\/html'|from 'hono\/utils\/html'/.test(text))
        .map(({ file }) => file);
    assert.deepEqual(found, []);
});

test('2: every attribute value is quoted', () => {
    assert.deepEqual(problems(unquotedValues), []);
});

test('3: no value in an on* handler but num()', () => {
    assert.deepEqual(problems(handlerValues), []);
});

test('4: no value in a <script> body but jsonData()', () => {
    assert.deepEqual(problems(scriptValues), []);
    // jsonData writes its block whole
    assert.ok(pages.some(({ text }) => text.includes("jsonData('app-config'")));
});

test('5: an address from a value goes through localUrl() or the asset versions', () => {
    assert.deepEqual(problems(addressValues), []);
});

test('6: no src or href to an http(s) literal', () => {
    assert.deepEqual(pages.flatMap(({ file, text }) => internetAddresses(text).map((m) => `${file}: ${m}`)), []);
});

test('the rules catch what they are for, and pass what is allowed', () => {
    const cases: [(t: string) => string[], string[], string[]][] = [
        [unquotedValues, ['<a href=${x}>', '<a\n  title=${x}>', '<i data-x=${x}>', '<a href= ${x}>', '<a href = /x/${y}>', '<i class=a${x}>'],
            ['<a href="${x}">', '<i class="a ${x}">', "<i title='${x}'>", '<input type=text>', '<p>a = ${x}</p>', '<i ${x}>']],
        [handlerValues, ['<b onclick="go(${x})">', '<b onchange="a(1, ${y})">', "<b onclick='go(${x})'>", '<b onclick = "go(${x})">',
            '<b onclick=go(${x})>', '<b onclick="go(${num(x) + y})">', '<b ONCLICK="go(${x})">'],
            ['<b onclick="go(${num(x)})">', '<b onclick="go(1)">', '<b title="go(${x})">', "<b onclick='go(${num(f(x))})'>"]],
        [scriptValues, ['<script>var a = ${x};</script>', '<script src="/a.js">${x}</script>', '<script type="x">\n${x}\n</script>',
            "<script type='x'>${x}</script>"],
            ['<script src="${a.asset(\'/js/a.js\')}"></script>', '<p>${x}</p><script>go()</script>']],
        [addressValues, ['<a href="${x}">', '<a href="/${item.link}">', '<img src="${a.asset(path)}">', '<a href="\\${x}">',
            '<form action="${url}">', '<a href="x${y}">', "<a href='${x}'>", '<a href = "${x}">', '<a href=${x}>', '<a HREF="${x}">',
            '<a href="${localUrl(a)}${b}">', '<a href="${localUrl(a)}/${b}">', '<a href="${update.url}">', '<a href="${localUrl(a) + b}">',
            '<a href="${a.asset(\'/js/a.js\') + x}">', '<img src="${guidePicture(a, b) + x}">'],
            ['<a href="${localUrl(x)}">', '<a href="/language/${code}?r=${u}">', '<a href="?page=${n}">', '<a href="#${id}">',
                '<link href="${ctx.assets.asset(\'/css/a.css\')}">', "<a href='${localUrl(x)}'>", '<a href="${serverUrl(host, port)}">', '<img src="${guidePicture(assets, name, lang, \'light\')}">',
                '<a href="${localUrl(x)}?r=${u}">', '<a title="${x}">', '<a href="/x">']],
        [internetAddresses, ['<script src="https://cdn.example/x.js">', '<a href=//other.example>', "<img SRC = 'http://x'>",
            '<a href="https://ntfy.sh">', '<a href="https://ntfy.sh.example" target="_blank">', '<img src="https://ntfy.sh">'],
            ['<a href="/x">', '<a title="https://x">', '<a href="https://ntfy.sh" target="_blank">']],
    ];
    for (const [rule, bad, good] of cases) {
        for (const t of bad) assert.notDeepEqual(rule(t), [], `${rule.name} misses ${t}`);
        for (const t of good) assert.deepEqual(rule(t), [], `${rule.name} refuses ${t}`);
    }
    assert.equal(templates('html`a ${html`<b>${c}</b>`} d`').length, 2);
    assert.equal(templates('html`a ${html`<b>${c}</b>`} d`')[0], 'a ${html`<b>${c}</b>`} d');
});
