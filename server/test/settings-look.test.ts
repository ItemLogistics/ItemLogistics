// The parts of the Settings page, of the screens of its modules and of "My Account" (#199): every tab in one look, each
// field and window with its name, no id twice, and the style sheet of these pages (css/settings.css) linked once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODULES } from '../src/modules/registry.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { TABS } from '../src/modules/settings/tabs.ts';
import { accountPage } from '../src/pages/account.ts';
import { setting, sql } from './notify-helpers.ts';
import { context } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

/** The page's own part, after the frame's */
const own = (page: string): string => {
    const from = page.indexOf('<link rel="stylesheet" href="/css/settings.css'), to = page.indexOf('</main>', from);
    assert.ok(from > page.indexOf('<main') && to > from, 'the style sheet is the first of the page');
    assert.equal(page.split('/css/settings.css?v=').length, 2, 'linked once, with its version');
    return page.slice(from, to);
};
const all = (text: string, what: RegExp): string[] => [...text.matchAll(what)].map((m) => m[1]!);

function check(page: string, at: string): void {
    const text = own(page);
    assert.deepEqual(all(text, /class="([^"]*\b(?:card|btn-primary|btn-secondary|btn-outline-\w+|btn-danger|btn-sm|badge bg-\w+|form-control-sm|accordion[\w-]*)\b[^"]*)"/g), [], `${at}: an old part`);
    assert.deepEqual(all(text, /<(?:button|a)\b[^>]*class="(btn (?!il-btn)[^"]*)"/g), [], `${at}: a button of the old look`);
    const ids = all(page, /\sid="([^"]+)"/g);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], `${at}: an id twice`);
    for (const id of [...all(text, /<label[^>]* for="([^"]+)"/g), ...all(text, /aria-(?:labelledby|describedby)="([^"]+)"/g)]) assert.ok(ids.includes(id), `${at}: ${id} is there`);
    const named = new Set(all(text, /<label[^>]* for="([^"]+)"/g));
    for (const [field] of text.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
        // The choices of a pager and of an accent colour stand inside what names them
        if (/type="hidden"|onchange="pgSz\(|name="accent"/.test(field)) continue;
        const id = /\sid="([^"]+)"/.exec(field)?.[1];
        assert.ok((id !== undefined && named.has(id)) || /aria-label="[^"]+"|title="[^"]+"/.test(field), `${at}: ${field} has a name`);
    }
    for (const [window] of text.matchAll(/<div class="modal fade[^>]*>/g)) assert.match(window, /class="modal fade il-win"[^>]* aria-labelledby="/, at);
}

test('every tab and every screen of a module has the parts of the new look, with a name for each field and window', async (t) => {
    const direct = settingsApp(t, { host: { ...NO_HOST, app: { ...NO_HOST.app, proxy: { enabled: false, redirectToTls: false }, supervised: true } } });
    const proxied = settingsApp(t, { host: { ...NO_HOST, app: { ...NO_HOST.app, proxy: { enabled: true, redirectToTls: false } } } });
    for (const { file } of [direct, proxied]) {
        setting(file, 'public.view.enabled', 'true');
        setting(file, 'ntfy.token', 'x');
        sql(file, "INSERT INTO Locations (Name) VALUES ('Shelf')");
        sql(file, "INSERT INTO Tags (Name) VALUES ('Spare')");
        sql(file, "INSERT INTO Categories (Name, Color, LocationRequired) VALUES ('Tools', '#dc3545', 0)");
        sql(file, "INSERT INTO NumberTemplates (Kind, Prefix, NextNumber, Digits) VALUES (1, 'A-', 1, 4)");
    }
    const screens = MODULES.filter((m) => m.form !== undefined || m.links !== undefined || ['webhooks', 'api', 'email'].includes(m.key));
    for (const { ask } of [direct, proxied]) for (const lang of ['en', 'de'])
        for (const query of [...TABS.map((tab) => `tab=${tab.key}`), ...screens.map((m) => `tab=modules&section=${m.key}`)])
            check(await (await ask(`?${query}&success=x&error=y`, { lang })).text(), `${query} ${lang}`);
});

test('"My Account" has them, too, with the switches and without', () => {
    const topics = [{ topic: 'lost', on: true }, { topic: 'summary', on: false }] as const;
    for (const lang of ['en', 'de'] as const) for (const role of ['Admin', 'Staff'])
        for (const mine of [{ topics: [], summary: 'off', note: 'none' }, { topics, summary: 'daily', note: null }] as const)
            check(accountPage(context({ user: {}, roles: [role], lang }), mine, null, { success: 'saved', error: 'wrong' }).toString(), `${role} ${lang}`);
});
