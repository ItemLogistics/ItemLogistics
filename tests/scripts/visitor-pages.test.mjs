// The pages for visitors who are not signed in: the sign-in form (login.js) and the public stock page (public-view.js). Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { element, elementPage } from './element-page.mjs';

// ── Signing in ──

const hidden = one => one.classList.contains('d-none');
/** The sign-in page, sent once with this answer of the server; answer is a function that gives what fetch does. */
async function signIn(answer, { stay = false, online = true } = {}) {
    const sent = [], field = (id, value, more = {}) => element('input', { attributes: { id }, own: { value, ...more } });
    const button = element('button', { attributes: { id: 'login-btn' }, own: { textContent: 'Sign In', disabled: false } });
    const error = element('div', { attributes: { id: 'login-error', class: 'alert alert-danger' }, own: { textContent: 'an older message' } });
    const form = element('form', { attributes: { id: 'login-form' }, children: [field('af-token', 'TOKEN'), field('returnUrl', '/Clients?x=1&y=2'), field('username', 'ann'),
        field('password', 'ä & 1'), field('stay', 'true', { checked: stay }), button] });
    const page = elementPage(['login.js'], [error, form], { location: { href: '/Auth/Login' }, navigator: { onLine: online }, noConnection: () => 'not sent', noServer: () => 'no server',
        fetch: (url, init) => { sent.push({ url, ...init, waiting: [button.disabled, button.textContent, hidden(error)] }); return answer(); } });
    let stopped = false;
    form.fire('submit', { preventDefault() { stopped = true; } });
    await new Promise(resolve => setTimeout(resolve, 0));
    return { sent, stopped, to: page.location.href, button: [button.disabled, button.textContent], error: hidden(error) ? null : error.textContent };
}
const refused = text => async () => ({ ok: false, text: async () => text });

test('the form is sent once with all its fields, while the button waits and the old message is gone', async () => {
    const { sent, stopped } = await signIn(async () => ({ ok: true, json: async () => ({ redirect: '/Clients' }) }));
    // The browser itself does not send it as well
    assert.deepEqual([sent.length, stopped], [1, true]);
    const [{ url, method, headers, body, credentials, waiting }] = sent;
    assert.deepEqual([url, method, credentials, headers['Content-Type'], waiting], ['/Auth/Login', 'POST', 'include', 'application/x-www-form-urlencoded', [true, 'Signing in…', true]]);
    assert.equal(typeof body, 'string');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(body)), { username: 'ann', password: 'ä & 1', returnUrl: '/Clients?x=1&y=2', stay: '', __RequestVerificationToken: 'TOKEN' });
    const { sent: [again] } = await signIn(refused(''), { stay: true });
    assert.equal(new URLSearchParams(again.body).get('stay'), 'true');
});

test('after signing in the page goes where the answer says, else to the overview; the button stays off', async () => {
    for (const [json, to] of [[async () => ({ redirect: '/Clients' }), '/Clients'], [async () => ({}), '/'], [async () => { throw new SyntaxError('no JSON'); }, '/']]) {
        const after = await signIn(async () => ({ ok: true, json }));
        assert.deepEqual([after.to, after.button, after.error], [to, [true, 'Signing in…'], null]);
    }
});

test('a refused sign-in shows the message of the server, and the form is free again', async () => {
    for (const [text, shown] of [['Wrong user name or password.', 'Wrong user name or password.'], ['', 'Login failed. Please try again.']]) {
        const after = await signIn(refused(text));
        assert.deepEqual([after.to, after.button, after.error], ['/Auth/Login', [false, 'Sign In'], shown]);
    }
});

test('without an answer the form says so and is free again', async () => {
    const fails = () => Promise.reject(new TypeError('Failed to fetch'));
    for (const [online, shown] of [[true, 'no server'], [false, 'not sent']]) {
        const after = await signIn(fails, { online });
        assert.deepEqual([after.to, after.button, after.error], ['/Auth/Login', [false, 'Sign In'], shown]);
    }
});

// ── The public stock page ──

/** Groups with so many rows each; seen() is the rows of each group that is seen. */
function publicPage(groups, own = {}) {
    const part = id => element('span', { attributes: { id: `pub-${id}` } }), [bar, range, label, prev, next] = ['pager-bar', 'range', 'lbl', 'prev', 'next'].map(part);
    const cards = groups.map(count => element('div', { attributes: { class: 'section-card' }, children: Array.from({ length: count }, () => element('div', { attributes: { class: 'item-row' } })) }));
    const link = element('a', { attributes: { hreflang: 'de' } }), other = element('a', { attributes: { href: '/' } }), header = element('header', { children: [link, other] });
    if (groups.length > 0) bar.append(range, label, prev, next);
    const page = elementPage(['public-view.js'], [header, ...cards, ...(groups.length > 0 ? [bar] : [])], own), isSeen = one => one.style.display !== 'none';
    return { page, links: () => header.children.length, seen: () => cards.filter(isSeen).map(card => card.children.filter(isSeen).length),
        bar: () => [range.textContent, label.textContent, prev.disabled, next.disabled] };
}

test('the public page shows 50 rows at first, and a group only with rows of this page', () => {
    const { page, seen, bar } = publicPage([30, 40, 5]);
    assert.deepEqual([seen(), bar()], [[30, 20], ['Showing 1–50 of 75', '1 / 2', true, false]]);
    page.pubPgGo(1);
    assert.deepEqual([seen(), bar()], [[20, 5], ['Showing 51–75 of 75', '2 / 2', false, true]]);
    page.pubPgGo(1);
    assert.deepEqual(bar()[1], '2 / 2');
    page.pubPgGo(-9);
    assert.deepEqual(seen(), [30, 20]);
});

test('another number of rows begins at the first page; on one page there is nothing to turn', () => {
    const { page, seen, bar } = publicPage([30, 40, 5]);
    page.pubPgSz('10'); page.pubPgGo(3);
    assert.deepEqual([seen(), bar()], [[10], ['Showing 31–40 of 75', '4 / 8', false, false]]);
    page.pubPgSz('100');
    assert.deepEqual([seen(), bar()], [[30, 40, 5], ['Showing 1–75 of 75', '', true, true]]);
    page.pubPgSz('all');
    assert.deepEqual(seen(), [10]);
});

test('a page without items has nothing to turn, and only one inside another site has no links for the language', () => {
    assert.equal(publicPage([]).links(), 2);
    assert.equal(publicPage([3]).links(), 2);
    assert.equal(publicPage([3], { top: {} }).links(), 1);
});
