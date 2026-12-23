// The DER writer and reader of server/src/tls/der.ts: encodings checked against values from X.690 and RFC 5280, and a
// reader that refuses what DER does not allow.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bits, bool, child, children, explicit, implicit, int, nul, octets, oid, oidText, read, readAt, seq, set, time, tlv, utf8 } from '../src/tls/der.ts';

const hex = (b: Buffer): string => b.toString('hex');

test('lengths: short form below 128, long form with the fewest bytes', () => {
    assert.equal(hex(tlv(0x04, Buffer.alloc(0))), '0400');
    assert.equal(hex(tlv(0x04, Buffer.alloc(127))).slice(0, 4), '047f');
    assert.equal(hex(tlv(0x04, Buffer.alloc(128))).slice(0, 6), '048180');
    assert.equal(hex(tlv(0x04, Buffer.alloc(256))).slice(0, 8), '04820100');
    assert.equal(hex(tlv(0x04, Buffer.alloc(70_000))).slice(0, 10), '0483011170');
});

test('integers: minimal two\'s complement, non-negative only', () => {
    assert.equal(hex(int(0)), '020100');
    assert.equal(hex(int(127)), '02017f');
    assert.equal(hex(int(128)), '02020080');
    assert.equal(hex(int(256)), '02020100');
    assert.equal(hex(int(2n ** 64n)), '0209010000000000000000');
    assert.equal(hex(int(Buffer.from('000001', 'hex'))), '020101');
    assert.equal(hex(int(Buffer.from('ff', 'hex'))), '020200ff');
    assert.equal(hex(int(Buffer.alloc(3))), '020100');
    assert.throws(() => int(-1), /non-negative/);
});

test('object identifiers, as RFC 5280 and X.690 encode them', () => {
    assert.equal(hex(oid('1.2.840.113549')), '06062a864886f70d');
    assert.equal(hex(oid('2.5.29.19')), '0603551d13');
    assert.equal(hex(oid('1.2.840.10045.4.3.2')), '06082a8648ce3d040302');
    assert.equal(hex(oid('2.999.3')), '0603883703');
    for (const text of ['1.2.840.113549.1.12.10.1.2', '2.16.840.1.101.3.4.1.42', '2.999.3', '0.9.2342']) {
        assert.equal(oidText(read(oid(text))), text);
    }
    for (const bad of ['1', '3.1', '1.40', '1.02', 'a.b', '']) assert.throws(() => oid(bad), /not an object identifier/, bad);
});

test('the other primitives', () => {
    assert.equal(hex(bool(true)), '0101ff');
    assert.equal(hex(bool(false)), '010100');
    assert.equal(hex(nul()), '0500');
    assert.equal(hex(octets(Buffer.from('ab', 'hex'))), '0401ab');
    assert.equal(hex(bits(Buffer.from([0x06]), 1)), '03020106');
    assert.equal(hex(utf8('Grüße')), `0c07${Buffer.from('Grüße').toString('hex')}`);
    assert.equal(hex(explicit(3, int(1))), 'a303020101');
    assert.equal(hex(implicit(2, Buffer.from('a'))), '820161');
    assert.equal(hex(implicit(0, Buffer.from('3000', 'hex'), true)), 'a0023000');
    // SET OF sorts its encodings, whatever order they come in.
    assert.equal(hex(set(int(2), int(1))), '3106020101020102');
});

test('times: UTCTime until 2049, GeneralizedTime from 2050, whole seconds', () => {
    assert.equal(time(new Date('2026-12-18T10:15:30.999Z')).toString('latin1', 2), '261218101530Z');
    assert.equal(time(new Date('2026-12-18T10:15:30Z'))[0], 0x17);
    assert.equal(time(new Date('2049-12-31T23:59:59Z')).toString('latin1', 2), '491231235959Z');
    const late = time(new Date('2050-01-01T00:00:00Z'));
    assert.equal(late[0], 0x18);
    assert.equal(late.toString('latin1', 2), '20500101000000Z');
    assert.throws(() => time(new Date('1949-12-31T00:00:00Z')), /cannot hold the year 1949/);
});

test('the reader walks what the writer wrote and refuses what DER forbids', () => {
    const doc = seq(int(5), seq(oid('2.5.4.3'), utf8('x')), explicit(0, octets(Buffer.alloc(200))));
    const top = read(doc);
    assert.equal(top.tag, 0x30);
    assert.equal(children(top).length, 3);
    assert.equal(hex(child(top, 0, 0x02).content), '05');
    assert.equal(oidText(child(child(top, 1), 0)), '2.5.4.3');
    assert.equal(child(child(top, 2, 0xa0), 0).content.length, 200);
    assert.throws(() => child(top, 0, 0x30), /has tag 0x2, not 0x30/);
    assert.throws(() => child(top, 5), /no element 5/);
    assert.throws(() => children(child(top, 0)), /not constructed/);

    assert.throws(() => read(Buffer.from('3080020101 0000'.replace(/ /g, ''), 'hex')), /indefinite length/);
    assert.throws(() => read(Buffer.from('04810100', 'hex')), /length not minimal/);
    assert.throws(() => read(Buffer.from('0482000100', 'hex')), /length not minimal/);
    assert.throws(() => read(Buffer.from('0403aabb', 'hex')), /longer than its input/);
    assert.throws(() => read(Buffer.from('0401aabb', 'hex')), /bytes after the element/);
    assert.throws(() => read(Buffer.from('1f0100', 'hex')), /high tag numbers/);
    assert.throws(() => readAt(Buffer.alloc(0), 0), /unexpected end/);
    assert.throws(() => read(Buffer.from('0485ffffffffff', 'hex')), /length too large/);
    // An object identifier cut off inside an arc, or with a padded arc.
    assert.throws(() => oidText(read(Buffer.from('06022a86', 'hex'))), /cut off/);
    assert.throws(() => oidText(read(Buffer.from('06032a8001', 'hex'))), /not minimal/);
    // One arc of many bytes would take time that grows with the square of its length
    assert.match(oidText(read(tlv(0x06, Buffer.from(`${'ff'.repeat(63)}01`, 'hex')))), /^2\.\d+$/);
    assert.throws(() => oidText(read(tlv(0x06, Buffer.from(`${'ff'.repeat(64)}01`, 'hex')))), /too long/);
});

test('bit strings: at most 7 unused bits, and those zero', () => {
    assert.equal(hex(bits(Buffer.from([0x80]), 7)), '03020780');
    assert.equal(hex(bits(Buffer.alloc(0))), '030100');
    for (const unused of [8, -1, 1.5]) assert.throws(() => bits(Buffer.from([0]), unused), /unused bits/, String(unused));
    assert.throws(() => bits(Buffer.alloc(0), 1), /1 unused bits/);
    assert.throws(() => bits(Buffer.from([0x81]), 7), /unused bits must be zero/);
});
