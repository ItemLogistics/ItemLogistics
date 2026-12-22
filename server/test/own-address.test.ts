// The reset page with each kind of host name (#65 step 8i, lib/own-address.ts): which names and addresses name this
// computer, and the inputs read as the .NET runtime read them on Linux (measured with dotnet fsi).
import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { test } from 'node:test';
import { domainName, ipBytes, isThisComputer, machineName, matches, resolvSuffix } from '../src/lib/own-address.ts';
import { requestAuthority } from '../src/lib/net-uri.ts';

const ADDRESSES = [ipBytes('192.168.1.5')!, ipBytes('fd00::5')!];
const DOMAINS = ['fritz.box', '', null];
// matches() gets Uri.Host, as the forgot page has it from the request (net-uri.ts)
const own = (host: string): boolean => matches(requestAuthority(false, host).host, 'Store-PC', DOMAINS, ADDRESSES);

test('the reset page with each kind of host name: this computer by name, by address or as loopback', () => {
    for (const host of ['localhost', 'localhost:5050', '127.0.0.1', '127.1.2.3', '[::1]', '192.168.1.5', '[::ffff:192.168.1.5]', '[fd00::5]',
        'STORE-PC', 'store-pc.local', 'store-pc.fritz.box', 'Store-PC.Fritz.Box:443', '0x7f.1', '2130706433'])
        assert.equal(own(host), true, host);
    for (const host of ['192.168.1.66', '[fd00::6]', 'other-pc', 'other-pc.fritz.box', 'store-pc.example.org', 'fritz.box', '', 'store-pc.',
        'store-pc.lan', 'local', '[::ffff:192.168.1.66]', 'localhost.other.example', 'localhost@other.example', '203.0.113.9:5050', 'invalid'])
        assert.equal(own(host), false, host);
});

test('the reset page with each kind of host name: the domains without their outer dots, blank ones skipped', () => {
    assert.equal(matches('pc.home.arpa', 'PC', ['.home.arpa.'], []), true);
    assert.equal(matches('pc.', 'PC', [' ', ''], []), false);
    assert.equal(matches('pc', 'PC', [], []), true);
    // the brackets of an address go before the name is compared
    assert.equal(matches('[pc]', 'pc', [], []), true);
    // a zone is not part of the address
    assert.equal(matches('fe80::1%eth0', 'pc', [], [ipBytes('fe80::1')!]), true);
});

test('the machine name, the DNS suffix of resolv.conf and the NIS domain name as the runtime read them', () => {
    assert.equal(machineName('store-pc.fritz.box'), 'store-pc');
    assert.equal(machineName('store-pc'), 'store-pc');
    assert.equal(machineName(), hostname().split('.')[0]);
    assert.equal(resolvSuffix('nameserver 127.0.0.53\nsearch fritz.box\n'), 'fritz.box');
    assert.equal(resolvSuffix('search one.example two.example\n'), 'two.example', 'the last of several');
    assert.equal(resolvSuffix('search\tone.example two.example\tthree.example\n'), 'three.example', 'after the last tab');
    assert.equal(resolvSuffix('search\tone.example two.example\n'), 'two.example');
    assert.equal(resolvSuffix('search fritz.box\r\n'), 'fritz.box\r', 'a carriage return stays');
    assert.equal(resolvSuffix('search a.example\nsearch b.example\n'), 'a.example', 'the first search line');
    assert.equal(resolvSuffix('domain fritz.box\n'), '', 'a domain line is not read');
    assert.equal(resolvSuffix('domain lan.example\nsearch fritz.box\n'), 'fritz.box', 'with both, the search line');
    assert.equal(resolvSuffix('searchfritz.box\n# search x\n'), '');
    assert.equal(resolvSuffix(' search fritz.box\n'), '', 'only at the start of a line');
    assert.equal(resolvSuffix('search \n'), '');
    assert.equal(resolvSuffix(''), '');
    assert.equal(domainName('(none)\n'), '');
    assert.equal(domainName('nis.example\n'), 'nis.example');
});

test('this computer as the runtime sees it now: loopback, localhost and its own name; other names and addresses not', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', machineName().toUpperCase()]) assert.equal(isThisComputer(host), true, host);
    assert.equal(isThisComputer('other-pc-that-is-not-here.example.org'), false);
    assert.equal(isThisComputer('192.0.2.77'), false);
});

test('the interfaces cannot be read: only the machine name and loopback name this computer, no error', () => {
    const fails = (): never => { throw new Error('uv_interface_addresses returned Unknown system error 97'); };
    for (const host of ['localhost', '127.0.0.1', '[::1]', machineName()]) assert.equal(isThisComputer(host, fails), true, host);
    for (const host of ['192.0.2.7', 'other-pc', `${machineName()}.other.example`]) assert.equal(isThisComputer(host, fails), false, host);
});
