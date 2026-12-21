// The brake on failed sign-ins (#65 step 8h, signin/brake.ts and signin/address.ts), on a clock the tests move: the
// window's edges, the wait from the 5th failure and no extension, a success clearing its key and nothing else, the
// slots of tries in flight, the bounds and the order keys give way in, the sweep, and the address classes.
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { test } from 'node:test';
import { ClientAddresses, ipv6Bytes, UNKNOWN } from '../src/signin/address.ts';
import { Brakes, isRefused, LIMIT, MAX_KEYS, WAIT_MS, WINDOW_MS, type Refused, type Slot } from '../src/signin/brake.ts';

const MIN = 60_000;

function setup(options: { maxKeys?: number } = {}) {
    let at = 1_000_000;
    const lines: { level: string; msg: string }[] = [];
    const brakes = new Brakes((level, msg) => lines.push({ level, msg }), { now: () => at, sweepEvery: false, ...options });
    return { brakes, login: brakes.map('login'), lines, add: (ms: number) => (at += ms), set: (ms: number) => (at = ms), now: () => at };
}

const slot = (taken: Refused | Slot): Slot => {
    assert.ok(!isRefused(taken), 'refused');
    return taken;
};
const refusedFor = (taken: Refused | Slot): number => {
    assert.ok(isRefused(taken), 'not refused');
    return taken.waitMs;
};

test('5 failures within 15 minutes: the key waits 15 minutes from the 5th, refused tries do not extend it', () => {
    const { login, add, lines } = setup();
    for (let i = 0; i < 4; i++) {
        slot(login.take('a', '192.0.2.1')).fail();
        add(3 * MIN);
    }
    // the first failure is 12 minutes old: still inside the window
    slot(login.take('a', '192.0.2.1')).fail();
    assert.deepEqual(lines, [{ level: 'info', msg: 'sign-in brake: login from 192.0.2.1 waits 15 min' }]);
    assert.equal(refusedFor(login.take('a', 'x')), WAIT_MS);
    add(14 * MIN);
    assert.equal(refusedFor(login.take('a', 'x')), MIN);
    add(MIN - 1);
    assert.equal(refusedFor(login.take('a', 'x')), 1);
    add(1);
    slot(login.take('a', 'x')).fail();
    assert.equal(lines.length, 1);
    assert.deepEqual(login.peek('a'), { failures: 1, slots: 0, waiting: false });
});

test('the window slides: a failure 15 minutes old no longer counts', () => {
    const { login, add } = setup();
    slot(login.take('a', 'x')).fail();
    add(5 * MIN);
    for (let i = 0; i < 3; i++) slot(login.take('a', 'x')).fail();
    add(10 * MIN);
    // the first is exactly 15 minutes old now
    slot(login.take('a', 'x')).fail();
    assert.deepEqual(login.peek('a'), { failures: 4, slots: 0, waiting: false });
    slot(login.take('a', 'x')).fail();
    assert.ok(login.peek('a')!.waiting);
});

test('the right password is refused while waiting; a success clears its own key and no other', () => {
    const { login } = setup();
    for (let i = 0; i < LIMIT; i++) slot(login.take('a|x', 'addr')).fail();
    assert.ok(isRefused(login.take('a|x', 'addr')));
    for (let i = 0; i < 4; i++) slot(login.take('b|x', 'addr')).fail();
    for (let i = 0; i < 4; i++) slot(login.take('a|y', 'addr')).fail();
    slot(login.take('a|y', 'addr')).succeed();
    assert.equal(login.peek('a|y'), undefined);
    assert.deepEqual(login.peek('b|x'), { failures: 4, slots: 0, waiting: false });
    assert.ok(login.peek('a|x')!.waiting);
});

test('tries in flight count: the 6th parallel try is refused for a minute; a release gives the slot back', () => {
    const { login, add } = setup();
    const open = Array.from({ length: LIMIT }, () => slot(login.take('a', 'x')));
    assert.equal(refusedFor(login.take('a', 'x')), MIN);
    open[0]!.release();
    open[0]!.fail(); // a second end of one slot changes nothing
    const sixth = slot(login.take('a', 'x'));
    assert.deepEqual(login.peek('a'), { failures: 0, slots: 5, waiting: false });
    for (const s of [...open.slice(1), sixth]) s.fail();
    assert.ok(login.peek('a')!.waiting);
    add(WAIT_MS);
    assert.deepEqual(login.peek('a'), { failures: 0, slots: 0, waiting: false });
});

test('clear with tries in flight: a success keeps the other slots, which never go below 0', () => {
    const { login, lines } = setup();
    for (let i = 0; i < 4; i++) slot(login.take('a', 'x')).fail();
    const [first] = [slot(login.take('a', 'x'))];
    assert.ok(isRefused(login.take('a', 'x')), '4 failures and one open slot');
    first.succeed();
    const [one, two] = [slot(login.take('a', 'x')), slot(login.take('a', 'x'))];
    one.succeed();
    assert.deepEqual(login.peek('a'), { failures: 0, slots: 1, waiting: false });
    two.succeed();
    assert.equal(login.peek('a'), undefined);
    // a link reset (8i) clears failures and wait, and keeps open slots
    for (let i = 0; i < 4; i++) slot(login.take('b', 'x')).fail();
    const inFlight = slot(login.take('b', 'x'));
    login.clear('b');
    assert.deepEqual(login.peek('b'), { failures: 0, slots: 1, waiting: false });
    inFlight.fail();
    assert.deepEqual(login.peek('b'), { failures: 1, slots: 0, waiting: false });
    assert.equal(lines.filter((l) => l.level === 'error').length, 0);
});

test('a slot ended after its key was dropped by hand is a logged error and changes nothing', () => {
    const { brakes, lines } = setup();
    const login = brakes.map('login');
    const s = slot(login.take('a', 'x'));
    // only a bug can do this: the sweep and the bounds never drop a key with open slots
    (login as unknown as { keys: Map<string, unknown> }).keys.delete('a');
    s.fail();
    assert.deepEqual(lines.map((l) => l.level), ['error']);
    assert.equal(login.peek('a'), undefined);
});

test('the sweep drops a key 15 minutes after its last failure, never one with open slots', () => {
    const { login, add } = setup();
    slot(login.take('old', 'x')).fail();
    const open = slot(login.take('busy', 'x'));
    add(WINDOW_MS);
    login.sweep();
    assert.equal(login.size, 1);
    assert.deepEqual(login.peek('busy'), { failures: 0, slots: 1, waiting: false });
    add(60 * MIN);
    login.sweep();
    assert.equal(login.size, 1);
    open.fail();
    add(WINDOW_MS);
    login.sweep();
    assert.equal(login.size, 0);
});

test('full: the key with the fewest failures gives way, the oldest first, a waiting one last, one with open slots never', () => {
    const { login, add, lines } = setup({ maxKeys: 6 });
    const fail = (key: string, n: number) => { for (let i = 0; i < n; i++) slot(login.take(key, 'x')).fail(); };
    fail('w', 5);
    fail('f3', 3);
    fail('f1-old', 1);
    add(1);
    fail('f1-new', 1);
    fail('f2', 2);
    const open = Array.from({ length: 5 }, () => slot(login.take('open', 'x')));
    assert.equal(login.size, 6);
    const keys = () => ['w', 'f3', 'f1-old', 'f1-new', 'f2', 'open'].filter((k) => login.peek(k) !== undefined);
    fail('n1', 1);
    assert.deepEqual(keys(), ['w', 'f3', 'f1-new', 'f2', 'open']);
    fail('n2', 1);
    assert.deepEqual(keys(), ['w', 'f3', 'f2', 'open']);
    fail('n3', 3);
    fail('n4', 3);
    fail('n5', 3);
    // n1 and n2 went, then f2
    assert.deepEqual(keys(), ['w', 'f3', 'open']);
    // the keys of 3 failures, f3 first; then the waiting keys, once every other key waits
    for (const k of ['a', 'b', 'c', 'd']) fail(k, 5);
    assert.deepEqual(keys(), ['w', 'open']);
    fail('e', 1);
    assert.deepEqual(keys(), ['open']);
    // every key has open slots: the new one is added above the bound
    const more = Array.from({ length: 6 }, (_, i) => slot(login.take(`more${i}`, 'x')));
    assert.equal(login.size, 7);
    for (const s of [...open, ...more]) s.release();
    assert.equal(lines.filter((l) => l.level === 'warn').length, 1, 'one warning an hour');
});

test('a hash that takes longer than 30 s with a full map: the key keeps its 5 slots, is not evicted, and ends well', () => {
    const { login, add } = setup({ maxKeys: 10 });
    const open = Array.from({ length: 5 }, () => slot(login.take('slow', 'x')));
    add(45_000);
    for (let i = 0; i < 50; i++) slot(login.take(`junk${i}`, 'x')).fail();
    assert.equal(refusedFor(login.take('slow', 'x')), MIN);
    for (const s of open) s.fail();
    assert.ok(login.peek('slow')!.waiting);
});

test('the maps are per kind: forgot keys never push out a login key', () => {
    const { brakes } = setup({ maxKeys: 3 });
    slot(brakes.map('login').take('a', 'x')).fail();
    for (let i = 0; i < 20; i++) slot(brakes.map('forgot').take(`f${i}`, 'x')).fail();
    assert.deepEqual(brakes.map('login').peek('a'), { failures: 1, slots: 0, waiting: false });
    assert.equal(brakes.map('forgot').size, 3);
});

test('the clock going back does not end a wait', () => {
    const { login, add } = setup();
    for (let i = 0; i < 5; i++) slot(login.take('a', 'x')).fail();
    add(-10 * MIN);
    const wait = refusedFor(login.take('a', 'x'));
    assert.ok(wait > WAIT_MS);
    add(10 * MIN + WAIT_MS);
    slot(login.take('a', 'x')).release();
});

// 100 batches of 20 new keys, each batch timed: the median batch, so a garbage collection or a busy machine during a
// few batches does not decide.
async function medianBatch(brakes: Brakes): Promise<number> {
    const batches: number[] = [];
    for (let b = 0; b < 100; b++) {
        const from = performance.now();
        for (let i = b * 20; i < b * 20 + 20; i++) slot(brakes.map(i % 2 === 0 ? 'login' : 'forgot').take(`new${i}`, 'x')).fail();
        batches.push(performance.now() - from);
        await tick();
    }
    return batches.sort((x, y) => x - y)[50]!;
}

test('no scan per request: with both maps full, new keys cost about what they cost with empty maps, and drop the key the rule names', async () => {
    const empty = await medianBatch(setup().brakes);
    const { brakes } = setup();
    for (const kind of ['login', 'forgot'] as const) {
        const map = brakes.map(kind);
        for (let i = 0; i < MAX_KEYS; i++) slot(map.take(`${kind}${i}`, 'x')).fail();
        assert.equal(map.size, MAX_KEYS);
    }
    const login = brakes.map('login');
    slot(login.take('login0', 'x')).fail();
    // Measured on one machine: about 0.02 ms a batch either way, and about 2 ms with a scan of the 50,000 keys per new key.
    // Against the same machine's empty maps, so a slow runner moves both.
    const full = await medianBatch(brakes);
    assert.ok(full < 10 * empty + 0.1, `median batch of 20 new keys: ${full.toFixed(3)} ms full, ${empty.toFixed(3)} ms empty`);
    // the oldest keys of one failure went first; login0 has two
    assert.equal(login.peek('login1'), undefined);
    assert.deepEqual(login.peek('login0'), { failures: 2, slots: 0, waiting: false });
    assert.equal(login.size, MAX_KEYS);
});

test('addresses: IPv4 and mapped IPv4 by themselves, the local network by its full address, the rest by /64', () => {
    let reads = 0;
    let at = 0;
    const lines: string[] = [];
    const a = new ClientAddresses({ interfaces: () => { reads++; return ['2001:db8:aa:1::5/64', 'fe80::1%eth0/64', 'bad/x']; },
        now: () => at, log: (level, msg) => lines.push(`${level} ${msg}`) });
    const key = (client: string) => a.of(client).key;
    assert.equal(key('192.0.2.7'), '192.0.2.7');
    assert.equal(key('::ffff:192.0.2.7'), '192.0.2.7');
    assert.equal(key('::FFFF:c000:0207'), '192.0.2.7');
    assert.equal(key('fe80::1:2%2'), 'fe80:0:0:0:0:0:1:2');
    assert.equal(key('fe80::1:2%eth0'), 'fe80:0:0:0:0:0:1:2');
    assert.equal(key('febf::9'), 'febf:0:0:0:0:0:0:9');
    assert.equal(key('fd12:3456::1'), 'fd12:3456:0:0:0:0:0:1');
    assert.equal(key('fc00::1'), 'fc00:0:0:0:0:0:0:1');
    assert.equal(key('2001:db8:aa:1:1:2:3:4'), '2001:db8:aa:1:1:2:3:4', 'inside the server\'s own prefix');
    assert.equal(key('2001:db8:aa:2:1:2:3:4'), '2001:db8:aa:2::/64');
    assert.equal(key('2001:DB8:AA:2:ffff::1'), '2001:db8:aa:2::/64');
    assert.deepEqual(a.of('2001:db8:aa:2::9'), { key: '2001:db8:aa:2::/64', address: '2001:db8:aa:2::9' });
    assert.deepEqual(a.of('FE80:0:0:0:0:0:1:2%3'), { key: 'fe80:0:0:0:0:0:1:2', address: 'fe80::1:2' });
    assert.equal(reads, 1, 'the interfaces are read at most once a minute');
    at += 60_000;
    key('2001:db8:aa:1::1');
    assert.equal(reads, 2);
    for (const bad of ['', ' ', 'unknown', '192.0.2', '1::2::3', 'example.org', '[::1]'])
        assert.deepEqual(a.of(bad), { key: UNKNOWN, address: UNKNOWN }, bad);
    assert.deepEqual(lines, ['warn sign-in brake: a request came without a readable client address; such requests share one count']);
    assert.deepEqual([...ipv6Bytes('::ffff:1.2.3.4')!], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 1, 2, 3, 4]);
});
