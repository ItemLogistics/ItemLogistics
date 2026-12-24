// The app's own style sheets (server/wwwroot/css): none grows over 500 lines, every one is linked, and every page that
// links them does it in the same order, so that a rule wins on one page over the same rules as on the next.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { ASSETS } from '../src/pages/assets.ts';
import { html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { context, REPOSITORY_WEBROOT } from './pages-helpers.ts';

const ORDER = ['site.css', 'frame.css', 'parts.css', 'print.css', 'windows.css', 'phone.css'];
const files = readdirSync(join(REPOSITORY_WEBROOT, 'css')).sort();

test('no style sheet has more than 500 lines', () => {
    for (const name of files) {
        const lines = readFileSync(join(REPOSITORY_WEBROOT, 'css', name), 'utf8').split('\n').length - 1;
        assert.ok(lines <= 500, `${name}: ${lines}`);
    }
});

test('every style sheet is linked, with its version, in one order: the colours first, the phone last', () => {
    assert.deepEqual(ORDER.toSorted(), files);
    assert.deepEqual(ASSETS.filter((path) => path.startsWith('/css/')).toSorted(), files.map((name) => `/css/${name}`));
    const pages = {
        'signed in': layout(context({ user: {}, roles: ['Admin'] }), { title: 'x', active: null, body: html`` }),
        anonymous: layout(context(), { title: 'x', active: null, body: html`` }),
        terminal: terminalPage(context({ user: {}, roles: ['Admin'] })),
    };
    for (const [name, page] of Object.entries(pages)) {
        const linked = [...page.toString().matchAll(/<link rel="stylesheet" href="([^"?]+)(\?v=[\w-]{43})?" \/>/g)];
        assert.deepEqual(linked.map((m) => m[1]).filter((path) => !path!.startsWith('/lib/')), ORDER.map((name) => `/css/${name}`), name);
        for (const m of linked) assert.equal(m[2] !== undefined, !m[1]!.startsWith('/lib/'), `${name}: ${m[0]}`);
    }
});
