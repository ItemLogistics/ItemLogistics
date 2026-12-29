// The page of the prepared orders (src/modules/orders/view.ts, #454): what a row says of an order and when its day has come, in the zone of the
// site; the two lists; which window and scripts each role gets, with the module on and off; and texts that look like markup.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { withOrdersOf } from './order-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { justSent, setting } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

const KEY = 'orders-page-'.padEnd(43, 'k');

function fixture(t: TestContext, now = '2027-01-19T20:00:00Z') {
    const s = withOrdersOf(pieces(t));
    setting(s.file, 'module.orders.enabled', 'true');
    const app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => Date.parse(now) });
    const page = async (query = '', { role = 'Staff', lang = 'en', zone = 'Pacific/Auckland' } = {}): Promise<string> => {
        const state = shell({ user: {}, path: '/Orders', returnUrl: '%2FOrders', zone });
        const res = await app.request(`/Orders${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(state) } });
        assert.equal(res.status, 200, query);
        return await res.text();
    };
    return { ...s, page };
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim();
const rowsOf = (page: string): string[] => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => textOf(row));
const scripts = (page: string): string[] => [...page.matchAll(/<script src="\/js\/(order[a-z-]*)\.js/g)].map((m) => m[1]!);

test('the list: the day that came first leads, with what each waits for, and the job only while its module is on', async (t) => {
    const s = fixture(t), drill = s.drill('Drill', 5), table = s.shelf('Table');
    const today = await s.make({ reviewOn: '2027-01-20', forName: 'Bea', jobNumber: 'J-1', locationId: table }), late = await s.make({ reviewOn: '2027-01-19', forName: 'Roth' });
    const later = await s.make({ reviewOn: '2027-01-21', forName: 'Kim' });
    await s.aside(today, drill, 2);
    await s.aside(later, drill, 1);
    await s.ready(later);
    assert.deepEqual(rowsOf(await s.page()), [
        `Roth Prepared order ${late} Review on Jan 19, 2027 0 pieces Overdue Nothing set aside yet`,
        `Bea Prepared order ${today} Table Review on Jan 20, 2027 2 pieces Review today In preparation`,
        `Kim Prepared order ${later} Review on Jan 21, 2027 1 piece Ready to hand over`,
    ]);
    // Where it is still the day before
    assert.deepEqual(rowsOf(await s.page('', { zone: 'UTC' })).map((row) => /Overdue|Review today/.exec(row)?.[0]), ['Review today', undefined, undefined]);
    setting(s.file, 'module.jobs.enabled', 'true');
    assert.equal(rowsOf(await s.page('', { lang: 'de' }))[1], `Bea Bereitstellung ${today} Auftrag J-1 Table Wiedervorlage am 20. Jan. 2027 2 Stück Wiedervorlage heute In Vorbereitung`);
    await s.cancel(today);
    await s.hand(later);
    assert.deepEqual(rowsOf(await s.page('?show=ended')).map((row) => row.replace(/ \w+ \d+, \d{4}/, '')), [`Kim Prepared order ${later} 1 piece Handed over`, `Bea Prepared order ${today} Job J-1 Table 2 pieces Cancelled`]);
    assert.equal(rowsOf(await s.page()).length, 1);
});

test('an empty list says so, and the switch marks the one that is shown', async (t) => {
    const s = fixture(t);
    for (const [query, text, open] of [['', 'No prepared order is waiting.', 'Waiting'], ['?show=ended', 'No prepared order has ended yet.', 'Ended']] as const) {
        const page = await s.page(query);
        assert.ok(textOf(page).includes(text), text);
        assert.match(page, new RegExp(`<a class="il-chip" href="[^"]*" aria-current="page">${open}</a>`));
        assert.equal(page.match(/class="il-chip" href="[^"]*" aria-current/g)?.length, 1);
    }
});

test('each role gets what it may do, and while the module is off nothing that sets aside', async (t) => {
    const s = fixture(t);
    await s.make();
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const on of [true, false]) {
        setting(s.file, 'module.orders.enabled', String(on));
        const page = await s.page('', { role }), books = role !== 'Viewer';
        assert.deepEqual(scripts(page), [...(books ? ['order-view', 'order-edit', ...(on ? ['order-scan'] : []), 'order-steps'] : ['order-view']), 'orders'], `${role} ${on}`);
        for (const [part, there] of [['openOrder(null)', books && on], ['id="order-code"', books && on], ['id="order-form"', books], ['id="order-hand"', books], ['"locations"', books], ['id="order-lines"', true]] as const)
            assert.equal(page.includes(part), there, `${role} ${on} ${part}`);
        assert.equal(page.includes('href="/Orders" class="topnav-link active"'), true, 'the link is there as long as an order is open');
    }
});

test('the window that opens with the page, and names that look like markup', async (t) => {
    const s = fixture(t);
    s.shelf('</script><b>"x"');
    const id = await s.make({ forName: '<b>x</b> & "y"' }), block = (page: string) => JSON.parse(/id="orders-page">([\s\S]*?)<\/script>/.exec(page)![1]!) as { open: unknown; locations: { name: string; check?: true }[] };
    assert.deepEqual([block(await s.page(`?open=${id}`)).open, block(await s.page()).open, block(await s.page('?open=x')).open], [id, null, null]);
    const page = await s.page(), { locations } = block(page);
    assert.ok(locations.some((l) => l.name === '</script><b>"x"'));
    assert.deepEqual(locations.filter((l) => l.check === true).map((l) => l.name), ['Returns']);
    assert.ok(!page.includes('<b>x</b>') && rowsOf(page)[0]!.startsWith('<b>x</b> & "y"'));
});
