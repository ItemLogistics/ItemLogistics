// The network ranges of the air-gap drop-in, for install.sh (docs/offline-updates.md, section 6). The drop-in drops
// every packet of the app to or from an address outside localhost and these ranges, incoming ones too, so the ranges
// are checked against the server's own addresses before anything is written:
//
//   node lan-check.mjs default "<own address/prefix> ..."
//     prints the networks of the server's own addresses (no loopback, no link-local, none that holds nothing but the
//     server's own addresses, such as the /32 of a point-to-point link), on one line
//   node lan-check.mjs check "<ranges>" "<own address/prefix> ..."
//     prints the ranges as systemd's IPAddressAllow= takes them, on one line; exits 1 with the reason when a range
//     is not an address, too wide or holds no address but the server's own, or when none of the server's own
//     addresses lies in them
//   node lan-check.mjs covers "<words of IPAddressAllow=>" "<address> ..."
//     exits 0 when one of the addresses, those of a database server, lies in one of the ranges, else 1
//
// Run as root by install.sh with the Node of the package, so it uses nothing but Node itself.
import { realpathSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';
import { fileURLToPath } from 'node:url';

const fail = (message) => {
    process.stderr.write(`${message}\n`);
    process.exit(1);
};

// The widest range accepted: wider ones would let the app reach much of the internet again. IPv6 allows /16 at most,
// except inside the unique local (fc00::/7) and link-local (fe80::/10) blocks, which may be given whole.
const MIN_PREFIX = { 4: 8, 6: 16 };
const MIN_TEXT = { 4: '/8 or narrower', 6: '/16 or narrower (or inside fc00::/7 or fe80::/10)' };

function parseIPv6(text) {
    let head = text;
    let tail = '';
    const gap = text.indexOf('::');
    if (gap >= 0) {
        head = text.slice(0, gap);
        tail = text.slice(gap + 2);
    }
    const words = (part) => {
        if (part === '') return [];
        const out = [];
        for (const word of part.split(':')) {
            if (word.includes('.')) {
                const v4 = parseIPv4(word);
                out.push(Number(v4 >> 16n), Number(v4 & 0xffffn));
            } else out.push(parseInt(word, 16));
        }
        return out;
    };
    const first = words(head);
    const last = words(tail);
    const all = gap >= 0 ? [...first, ...Array(8 - first.length - last.length).fill(0), ...last] : first;
    return all.reduce((value, word) => (value << 16n) | BigInt(word), 0n);
}

function parseIPv4(text) {
    return text.split('.').reduce((value, part) => (value << 8n) | BigInt(Number(part)), 0n);
}

/** { family, value, prefix } of "address[/prefix]", or a reason why not. */
export function parseRange(text) {
    const [address, prefixText, extra] = text.split('/');
    if (extra !== undefined) return { error: `'${text}' is not an address or a range` };
    const family = isIPv4(address) ? 4 : isIPv6(address) ? 6 : 0;
    if (!family) return { error: `'${text}' is not an address or a range` };
    const bits = family === 4 ? 32 : 128;
    if (prefixText !== undefined && !/^\d{1,3}$/.test(prefixText)) return { error: `'${text}' has no valid prefix length` };
    const prefix = prefixText === undefined ? bits : Number(prefixText);
    if (prefix > bits) return { error: `'${text}' has no valid prefix length` };
    const value = family === 4 ? parseIPv4(address) : parseIPv6(address);
    return { family, value, prefix, bits };
}

const mask = ({ prefix, bits }) => ((1n << BigInt(bits)) - 1n) ^ ((1n << BigInt(bits - prefix)) - 1n);
const network = (range) => ({ ...range, value: range.value & mask(range) });
const contains = (range, address) =>
    range.family === address.family && (address.value & mask(range)) === range.value;

export function format({ family, value, prefix }) {
    if (family === 4) {
        const parts = [24n, 16n, 8n, 0n].map((shift) => String((value >> shift) & 0xffn));
        return `${parts.join('.')}/${prefix}`;
    }
    const words = [];
    for (let i = 7; i >= 0; i--) words.push(Number((value >> BigInt(i * 16)) & 0xffffn));
    // The longest run of zero words (two or more) becomes "::".
    let best = -1;
    let bestLength = 1;
    for (let i = 0; i < 8; i++) {
        let j = i;
        while (j < 8 && words[j] === 0) j++;
        if (j - i > bestLength) {
            best = i;
            bestLength = j - i;
        }
        i = Math.max(i, j - 1);
    }
    const hex = (list) => list.map((word) => word.toString(16)).join(':');
    const text = best < 0 ? hex(words) : `${hex(words.slice(0, best))}::${hex(words.slice(best + bestLength))}`;
    return `${text}/${prefix}`;
}

const LOCAL_ONLY = ['127.0.0.0/8', '::1/128', '169.254.0.0/16', 'fe80::/10'].map((text) => network(parseRange(text)));
const IPV6_PRIVATE = ['fc00::/7', 'fe80::/10'].map((text) => network(parseRange(text)));

const tooWide = (net) =>
    net.prefix < MIN_PREFIX[net.family]
    && !(net.family === 6 && IPV6_PRIVATE.some((block) => net.prefix >= block.prefix && contains(block, net)));

/** The server's own addresses that clients can reach: no loopback, no link-local. */
export function ownAddresses(list) {
    const out = [];
    for (const text of list) {
        const address = parseRange(text.replace(/%[^/]*/, ''));
        if (address.error || LOCAL_ONLY.some((range) => contains(range, address))) continue;
        out.push(address);
    }
    return out;
}

/** Whether what IPAddressAllow= lists lets the app reach one of the addresses. Of systemd's other names for ranges only any lies outside this computer's link. */
export function covers(allowed, addresses) {
    const words = allowed.flatMap((word) => (word === 'localhost' ? ['127.0.0.0/8', '::1/128'] : [word]));
    const ranges = words.map(parseRange).filter((range) => !range.error).map(network);
    return allowed.includes('any') || addresses.map(parseRange).some((address) => !address.error && ranges.some((range) => contains(range, address)));
}

const unique = (list) => [...new Set(list)];

/** Whether every address of the range is one of the server's own, so that no client could be in it. */
function ownOnly(range, addresses) {
    const inside = unique(addresses.filter((address) => contains(range, address)).map((address) => address.value));
    return BigInt(inside.length) >= 1n << BigInt(range.bits - range.prefix);
}

export function defaultRanges(own) {
    const addresses = ownAddresses(own);
    const nets = addresses.map(network).filter((net) => !ownOnly(net, addresses));
    return unique(nets.map(format));
}

/** { ranges } in systemd's form, or { error }; notes are things worth saying that do not stop it. */
export function checkRanges(text, own) {
    const notes = [];
    const ranges = [];
    const words = text.split(/[\s,]+/).filter(Boolean);
    if (words.length === 0) return { error: 'no network range given' };
    for (const word of words) {
        const range = parseRange(word);
        if (range.error) return { error: range.error };
        const net = network(range);
        if (tooWide(net))
            return { error: `'${word}' is too wide: give the networks of the clients, ${MIN_TEXT[range.family]}` };
        if (net.value !== range.value) notes.push(`'${word}' is taken as ${format(net)}`);
        ranges.push(net);
    }
    const addresses = ownAddresses(own);
    const hostOnly = ranges.find((range) => ownOnly(range, addresses));
    if (hostOnly) {
        return { error: `'${format(hostOnly)}' holds only this server's own address, no client: give the networks of `
            + 'the clients, such as 192.168.10.0/24' };
    }
    const reached = addresses.filter((address) => ranges.some((range) => contains(range, address)));
    if (reached.length === 0) {
        const list = addresses.map((address) => format(address).replace(/\/\d+$/, '')).join(', ') || 'none';
        return { error: `none of this server's addresses (${list}) lies in these ranges, so no client could reach it: `
            + "add this server's own network as well" };
    }
    for (const address of addresses)
        if (!reached.includes(address))
            notes.push(`this server's address ${format(address).replace(/\/\d+$/, '')} lies outside the ranges`);
    return { ranges: unique(ranges.map(format)), notes };
}

// Run as a program (also through a symlinked folder such as /opt/itemlogistics/current), not when a test imports it.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [command, first = '', second = ''] = process.argv.slice(2);
    const words = (text) => text.split(/\s+/).filter(Boolean);
    if (command === 'default') {
        process.stdout.write(`${defaultRanges(words(first)).join(' ')}\n`);
    } else if (command === 'check') {
        const result = checkRanges(first, words(second));
        if (result.error) fail(result.error);
        for (const note of result.notes) process.stderr.write(`${note}\n`);
        process.stdout.write(`${result.ranges.join(' ')}\n`);
    } else if (command === 'covers') {
        process.exitCode = covers(words(first), words(second)) ? 0 : 1;
    } else {
        fail('usage: node lan-check.mjs default "<addresses>" | check "<ranges>" "<addresses>" | covers "<ranges>" "<addresses>"');
    }
}
