// The frame of a signed-in visitor (#199): the desk, the phone bar and the menu of the phone. Whatever a role reaches from
// the desk it reaches from the phone bar or its menu, and nothing it may not use; the open page is marked in both; the
// entries of the account stand once; the notice of a new version is in the desk, in the menu and as a dot on its button.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html } from '../src/pages/html.ts';
import { layout, type Active } from '../src/pages/layout/index.ts';
import { allOn, context, type ContextOptions } from './pages-helpers.ts';

function frame(options: ContextOptions, active: Active | null = null): { page: string; desk: string; bar: string; menu: string } {
    const page = layout(context({ user: {}, ...options }), { title: 'x', active, body: html`<p>body</p>` }).toString();
    const part = (from: string, to: string): string => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)));
    return { page, desk: part('<header id="topnav">', '</header>'), bar: part('<nav id="phone-bar"', '</nav>'), menu: part('id="menuModal"', '</footer>') };
}
const links = (part: string): string[] => [...part.matchAll(/<a\b[^>]*?href="(\/[A-Za-z]*)"/g)].map((m) => m[1]!);
const current = (part: string): string[] => [...part.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)].map(([tag]) => {
    assert.match(tag, /class="[^"]*\bactive"/);
    return /href="([^"]*)"/.exec(tag)![1]!;
});
/** The entries phone-bar.js moves into the menu. */
const ACCOUNT = ['/Account'];

test('a phone reaches what the desk shows, for each role and with the reports switched off', () => {
    const common = ['/', '/Inventory', '/Clients', '/Orders', '/Services', '/Software', '/UserGuide', ...ACCOUNT];
    const wanted: Readonly<Record<string, readonly string[]>> = {
        Admin: [...common, '/Reports', '/Settings', '/Terminal'], Manager: [...common, '/Reports', '/Settings', '/Terminal'],
        Viewer: [...common, '/Reports', '/Settings'], Staff: [...common, '/Terminal'],
    };
    for (const [role, all] of Object.entries(wanted)) {
        for (const off of [null, 'reports']) {
            const { desk, bar, menu } = frame({ roles: [role], modules: allOn(off) });
            const here = all.filter((href) => off === null || href !== '/Reports').toSorted();
            assert.deepEqual([...new Set(links(desk))].toSorted(), here, `${role}, ${off ?? 'nothing'} off: the desk`);
            assert.deepEqual([...links(bar), ...links(menu), ...ACCOUNT].toSorted(), here, `${role}, ${off ?? 'nothing'} off: the phone`);
            assert.deepEqual(links(bar), ['/', '/Inventory', '/Clients']);
            for (const part of [desk, bar]) assert.equal(part.match(/onclick="quickScan\(\)"/g)?.length, 1, role);
        }
    }
});

test('the prepared orders have a link for every role while their module is on, and while it is off as long as one is open', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const [modules, ordersShown, there] of [[allOn(), undefined, true], [allOn('orders'), undefined, false], [allOn('orders'), true, true]] as const) {
        const { desk, bar, menu } = frame({ roles: [role], modules, ...(ordersShown === undefined ? {} : { ordersShown }) });
        assert.deepEqual([desk, menu, bar].map((part) => links(part).includes('/Orders')), [there, there, false], `${role} ${there}`);
    }
});

test('the contracts have a link after the prepared orders for every role while their module is on; a chosen name stands there as text, all of it in the title', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const on of [true, false]) {
        const { desk, bar, menu } = frame({ roles: [role], modules: allOn(on ? null : 'services') });
        assert.deepEqual([desk, menu, bar].map((part) => links(part).includes('/Services')), [on, on, false], `${role} ${on}`);
        if (on) for (const part of [desk, menu]) assert.equal(links(part)[links(part).indexOf('/Services') - 1], '/Orders', role);
    }
    const shown = (services: string, lang: string): string[] => ['desk', 'menu'].map((part) => /<a href="\/Services"[^>]*>.*?<\/a>/s.exec(frame({ services, lang })[part as 'desk'])![0]);
    for (const [services, lang, name] of [['', 'en', 'Contracts'], ['', 'de', 'Vertr\u00e4ge'], ['Sub Services', 'de', 'Sub Services'], ['<b>"x"', 'en', '&lt;b&gt;&quot;x&quot;']] as const)
        for (const link of shown(services, lang)) assert.ok(link.includes(` title="${name}"`) && link.includes(`<span class="nav-name">${name}</span>`), link);
    // No other link has the class that cuts a name off
    assert.equal(frame({}).page.match(/nav-name/g)?.length, 2);
});

test('the software has a link after the contracts for every role while its module is on', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const on of [true, false]) {
        const { desk, bar, menu } = frame({ roles: [role], modules: allOn(on ? null : 'software') });
        assert.deepEqual([desk, menu, bar].map((part) => links(part).includes('/Software')), [on, on, false], `${role} ${on}`);
        if (on) for (const part of [desk, menu]) assert.equal(links(part)[links(part).indexOf('/Software') - 1], '/Services', role);
    }
});

test('the scan window has what the role may do: to refill, edit and add an item is for Admin and Manager', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const { page } = frame({ roles: [role], modules: allOn(null) }), scan = page.slice(page.indexOf('id="scannerModal"'), page.indexOf('id="metadataInfoModal"'));
        for (const part of ['id="btn-restock"', 'id="item-edit-link"', 'id="picker-add-item"', 'id="quick-add-form"', 'onclick="showQuickAddForm()"'])
            assert.equal(scan.includes(part), role === 'Admin' || role === 'Manager', `${role}: ${part}`);
        assert.equal(scan.includes('id="scan-list-btn"'), role !== 'Viewer', role);
        assert.ok(scan.includes('id="btn-consume"') && scan.includes('id="not-found"'), role);
    }
});

test('the open page is marked once in the desk and once on the phone, and on no other link', () => {
    const PAGES: Readonly<Record<Active, string>> = { Dashboard: '/', Inventory: '/Inventory', Clients: '/Clients', Orders: '/Orders', Services: '/Services', Software: '/Software', Reports: '/Reports', Settings: '/Settings', UserGuide: '/UserGuide' };
    for (const [active, href] of Object.entries(PAGES)) {
        const { page, desk, bar, menu } = frame({}, active as Active);
        assert.deepEqual([current(desk), current(bar + menu)], [[href], [href]], active);
        assert.equal(page.match(/ aria-current=/g)?.length, 2, active);
    }
    assert.equal(frame({}).page.match(/ aria-current=/g), null);
});

test('the entries of the account stand once, and the place in the menu waits for them', () => {
    const { page, desk, menu } = frame({ user: { displayName: 'Kim Doe' } });
    for (const one of ['Kim Doe', 'id="user-menu"', 'id="theme-toggle"', 'id="theme-icon"', 'id="install-app-entry"', 'href="/Account"', 'action="/Auth/Logout"', 'href="/language/de?'])
        assert.deepEqual([page.split(one).length, desk.split(one).length], [2, 2], one);
    assert.match(menu, /<div id="menu-account"><\/div>/);
    assert.match(page, /data-bs-toggle="modal" data-bs-target="#menuModal"/);
});

test('the first stop of the Tab key leads to the content, and the scripts of the frame end with scanner.js', () => {
    const { page } = frame({ roles: ['Viewer'] });
    const body = page.slice(page.indexOf('<body>'));
    assert.match(/<(?:a|button|input)\b[^>]*>/.exec(body)![0], /^<a href="#main"/);
    assert.match(body, /<main id="main" tabindex="-1"/);
    const scripts = [...page.matchAll(/<script src="([^"?]+)/g)].map((m) => m[1]!);
    assert.equal(scripts.at(-1), '/js/scanner.js');
    assert.ok(scripts.indexOf('/js/phone-bar.js') > scripts.indexOf('/lib/bootstrap/js/bootstrap.bundle.min.js'));
});

test('a visitor who is not signed in has no desk, no phone bar and no menu', () => {
    const page = layout(context({ user: null }), { title: 'x', active: null, body: html`` }).toString();
    assert.doesNotMatch(page, /topnav|phone-bar|menuModal|skip-link/);
});

test('the desk field is one on a page, for every role; "Scan several" is there for those who may book', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const { page, desk } = frame({ roles: [role] });
        assert.equal(page.split('role="combobox"').length, 2, role);
        for (const [name, value] of [['type', 'search'], ['aria-expanded', 'false'], ['aria-controls', 'desk-list'], ['aria-label', 'Search or scan']])
            assert.match(desk, new RegExp(`<input [^>]*id="desk-q"[^>]* ${name}="${value}"|<input type="${value}" id="desk-q"`), `${role}: ${name}`);
        assert.match(desk, /<ul id="desk-list" role="listbox" aria-label="Hits"><\/ul>/);
        assert.equal(desk.includes('onclick="scanSeveralNow()"'), role !== 'Viewer', role);
        assert.doesNotMatch(desk, /autofocus/);
    }
});
