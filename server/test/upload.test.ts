// A file sent with a form (src/lib/upload.ts, #65 step 10i): which part is the file, the text fields beside it, and what is
// refused: another body, one that is cut off, and too many bytes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { readUpload, type Upload } from '../src/lib/upload.ts';

type Body = ConstructorParameters<typeof Response>[0];
const LIMIT = 1_000;
const bytes = (n: number): Uint8Array<ArrayBuffer> => new Uint8Array(n).fill(97);
const file = (content: string | Uint8Array<ArrayBuffer>, name = 'items.csv'): File => new File([content], name);

/** What readUpload(c, 'csvFile', 1000) gives for a request; its body has been read to the end. */
async function upload(body: Body, headers: Record<string, string> = {}): Promise<Upload | 400 | 413> {
    const app = new Hono();
    let result: Upload | 400 | 413 | undefined;
    const request = new Request('http://localhost/', { method: 'POST', body, headers });
    app.post('/', async (c) => {
        result = await readUpload(c, 'csvFile', LIMIT);
        return c.text('');
    });
    assert.equal((await app.request(request)).status, 200);
    assert.ok(request.bodyUsed);
    return result!;
}
function form(...parts: [string, string | File][]): FormData {
    const data = new FormData();
    for (const [name, value] of parts) typeof value === 'string' ? data.append(name, value) : data.append(name, value);
    return data;
}
async function read(body: Body, headers?: Record<string, string>): Promise<Upload> {
    const result = await upload(body, headers);
    assert.ok(typeof result !== 'number', `${String(result)}`);
    return result;
}
const text = (result: Upload): string | null => (result.file === null ? null : Buffer.from(result.file).toString());

const raw = (parts: string): [string, Record<string, string>] => [parts.replaceAll('\n', '\r\n'), { 'Content-Type': 'multipart/form-data; boundary=XX' }];
const PART = '--XX\nContent-Disposition: form-data; name="csvFile"; filename="a.csv"\nContent-Type: text/csv\n\na,b\n';

test('the file of the field, with its bytes as they are, and the text fields beside it', async () => {
    const result = await read(form(['giveNumbers', 'true'], ['csvFile', file(new Uint8Array([0xff, 0xfe, 0, 13, 10]))], ['note', 'ä'], ['note', '2']));
    assert.deepEqual([...result.file!], [0xff, 0xfe, 0, 13, 10]);
    assert.deepEqual([result.form('GIVENUMBERS'), result.form('note'), result.form('csvFile'), result.form('other')], [['true'], ['ä', '2'], [], []]);
    assert.deepEqual([result.form.names, result.form.files], [['giveNumbers', 'note', 'note'], ['csvFile']]);
    assert.equal(text(await read(...raw(`${PART}--XX--\n`))), 'a,b');
});

test('no file: none sent, another field, a field left blank, a file without a byte', async () => {
    for (const [what, body] of Object.entries({
        none: form(['giveNumbers', 'true']), other: form(['file', file('a')]), text: form(['csvFile', 'a,b']), empty: form(['csvFile', file('')]),
    })) assert.equal((await read(body)).file, null, what);
    const blank = await read(...raw('--XX\nContent-Disposition: form-data; name="csvFile"; filename=""\nContent-Type: application/octet-stream\n\n\n--XX--\n'));
    assert.deepEqual([blank.file, blank.form.files], [null, []]);
});

test('of two files the first counts; the name of the field ignores case', async () => {
    assert.equal(text(await read(form(['other', file('x')], ['csvfile', file('first')], ['csvFile', file('second')]))), 'first');
});

test('a body that is not the form it says it is: 400', async () => {
    assert.equal(await upload('a,b', { 'Content-Type': 'text/csv' }), 400);
    assert.equal(await upload('csvFile=a', { 'Content-Type': 'application/x-www-form-urlencoded' }), 400);
    assert.equal(await upload(PART, { 'Content-Type': 'multipart/form-data' }), 400, 'no boundary');
    assert.equal(await upload(raw(`${PART}--XX--\n`)[0], { 'Content-Type': 'multipart/form-data; boundary=YY' }), 400, 'a wrong boundary');
    assert.equal(await upload(...raw(PART)), 400, 'cut off in the file');
    assert.equal(await upload(...raw(PART.slice(0, 40))), 400, 'cut off in the head');
    assert.equal(await upload('', { 'Content-Type': 'multipart/form-data; boundary=XX' }), 400, 'empty');
});

test('a file of the most bytes passes, one byte more is 413, and so is a body far over it', async () => {
    assert.equal((await read(form(['csvFile', file(bytes(LIMIT))]))).file!.length, LIMIT);
    assert.equal(await upload(form(['csvFile', file(bytes(LIMIT + 1))])), 413);
    assert.equal(await upload(form(['csvFile', file('a')], ['note', 'x'.repeat(100_000)])), 413);
    assert.equal(await upload(bytes(200_000), { 'Content-Type': 'text/csv' }), 400, 'the type is looked at first');
});
