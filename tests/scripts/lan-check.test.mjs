// Tests for linux/system/lan-check.mjs, the range check of the air-gap drop-in that install.sh runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRanges, covers, defaultRanges, format, parseRange } from '../../linux/system/lan-check.mjs';

test('the server\'s own networks are offered without loopback and link-local', () => {
    const own = ['127.0.0.1/8', '::1/128', '192.168.10.5/24', '169.254.3.4/16', 'fe80::1/64', 'fd12:3456:789a:1::5/64',
        '10.1.2.3/16', '192.168.10.6/24'];
    assert.deepEqual(defaultRanges(own), ['192.168.10.0/24', 'fd12:3456:789a:1::/64', '10.1.0.0/16']);
    assert.deepEqual(defaultRanges(['127.0.0.1/8']), []);
});

test('a network that holds only the server\'s own addresses is not offered', () => {
    // A /32 or /128 on the interface, as on many rented servers and point-to-point links, and a /31 of two own ones.
    assert.deepEqual(defaultRanges(['203.0.113.5/32', '2001:db8::5/128']), []);
    assert.deepEqual(defaultRanges(['10.9.0.0/31', '10.9.0.1/31', '192.168.10.5/24']), ['192.168.10.0/24']);
});

test('ranges come out as systemd takes them, host bits cleared and noted', () => {
    const result = checkRanges('192.168.10.7/24, 10.0.0.0/8  fd00::/8', ['192.168.10.5/24']);
    assert.deepEqual(result.ranges, ['192.168.10.0/24', '10.0.0.0/8', 'fd00::/8']);
    assert.deepEqual(result.notes, ["'192.168.10.7/24' is taken as 192.168.10.0/24"]);
    assert.deepEqual(checkRanges('192.168.10.0/24 10.1.1.9', ['192.168.10.5/24']).ranges, ['192.168.10.0/24', '10.1.1.9/32'],
        'a client\'s address');
});

test('a range that holds no address but the server\'s own is refused', () => {
    const own = ['192.168.10.5/24', '203.0.113.5/32', 'fd00::5/64'];
    for (const ranges of ['192.168.10.5', '192.168.10.5/32', '192.168.10.0/24 192.168.10.5/32', 'fd00::5/128',
        '203.0.113.5/32']) {
        assert.match(checkRanges(ranges, own).error ?? '', /holds only this server's own address, no client/, ranges);
    }
    assert.match(checkRanges('10.9.0.0/31', ['10.9.0.0/31', '10.9.0.1/31']).error, /holds only this server's own/);
    // The network around a /32 address is fine: it holds clients.
    assert.deepEqual(checkRanges('203.0.113.0/24', ['203.0.113.5/32']).ranges, ['203.0.113.0/24']);
});

test('a range without any of the server\'s addresses is refused, a missing one is noted', () => {
    assert.match(checkRanges('10.0.0.0/8', ['192.168.10.5/24']).error,
        /none of this server's addresses \(192\.168\.10\.5\) lies in these ranges.*add this server's own network as well/);
    const both = checkRanges('192.168.10.0/24', ['192.168.10.5/24', '10.1.2.3/16']);
    assert.deepEqual(both.ranges, ['192.168.10.0/24']);
    assert.deepEqual(both.notes, ["this server's address 10.1.2.3 lies outside the ranges"]);
});

test('wide ranges, bad addresses and bad prefixes are refused', () => {
    const own = ['192.168.10.5/24', 'fd00::5/64'];
    for (const [ranges, pattern] of [
        ['0.0.0.0/0', /too wide/], ['10.0.0.0/7', /too wide/], ['::/0', /too wide/], ['fc00::/6', /too wide/],
        ['2000::/7', /too wide.*\/16 or narrower/], ['2001:db8::/15', /too wide/], ['2000::/3', /too wide/],
        ['fe80::/9', /too wide/],
        ['192.168.10.300/24', /not an address/], ['192.168.10.0/33', /no valid prefix/], ['192.168.10.0/x', /no valid prefix/],
        ['192.168.10.0/24/1', /not an address/], ['localhost', /not an address/], ['', /no network range/],
    ]) assert.match(checkRanges(ranges, own).error ?? '', pattern, ranges);
    assert.deepEqual(checkRanges('fc00::/7', own).ranges, ['fc00::/7']);
    assert.deepEqual(checkRanges('192.168.10.0/24 2001:db8::/32 fe80::/10', own).ranges,
        ['192.168.10.0/24', '2001:db8::/32', 'fe80::/10']);
});

test('whether the rules let the app reach a database server', () => {
    // Debian gives the computer's own name 127.0.1.1 in /etc/hosts
    for (const address of ['127.0.1.1', '::1']) assert.ok(covers(['localhost', '192.168.10.0/24'], [address]) && !covers(['192.168.10.0/24'], [address]), address);
    const allowed = ['localhost', '192.168.10.0/24', '10.9.8.7', 'fd00:1::/64'];
    for (const [address, reached] of [['192.168.10.7', true], ['192.168.11.7', false], ['10.9.8.7', true], ['10.9.8.8', false], ['fd00:1::5', true], ['fd00:2::5', false], ['x', false]])
        assert.equal(covers(allowed, [address]), reached, address);
    assert.ok(covers(allowed, ['192.168.11.7', '192.168.10.7']), 'one of several addresses of a name is enough');
    assert.ok(covers(['any'], ['192.168.11.7']) && !covers([], ['192.168.11.7']));
});

test('IPv6 is written in its short form', () => {
    for (const [input, output] of [
        ['2001:db8:0:0:1:0:0:1/128', '2001:db8::1:0:0:1/128'], ['fe80::/10', 'fe80::/10'], ['::/0', '::/0'],
        ['1:2:3:4:5:6:7:8/64', '1:2:3:4:5:6:7:8/64'], ['1:0:2:0:3:0:4:0/64', '1:0:2:0:3:0:4:0/64'],
        ['::ffff:192.168.1.1/128', '::ffff:c0a8:101/128'],
    ]) assert.equal(format(parseRange(input)), output);
});
