// barcode-scanner.js: which reader of codes a browser gets, a code read from a photo, and the camera switched on and off.
// What the camera counts as read is in scan-camera.test.mjs and scripts.test.mjs.
// Run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain } from './scan-page.mjs';

const later = () => new Promise(done => setTimeout(done, 0));
const until = async done => { for (let i = 0; i < 500 && !done(); i++) await new Promise(next => setTimeout(next, 2)); assert.ok(done(), 'nothing came of it'); };

// A page with a camera, photos and canvases. native: the formats the browser's own reader knows, a function that gives the answer,
// or undefined for a browser without one. zbar: what becomes of the script of the library: 'loads', 'fails' or 'empty' (loaded without
// giving anything), or a function that says it for each time; held: only once seen.answer() is called. codes(): what either reader reads now.
function browser({ native, zbar = 'loads', held = false, codes = () => [], camera = async () => {}, photo = [800, 600] } = {}) {
    const seen = { scripts: [], pictures: [], canvases: 0, detected: 0, stopped: 0, asked: [], links: [], freed: [], pages: [] };
    const read = () => { const found = codes(); if (found instanceof Error) throw found; return found; };
    const page = load(['barcode-scanner.js'], {
        cancelAnimationFrame() {},
        requestAnimationFrame: next => { seen.pages.push(next); return seen.pages.length; },
        navigator: { mediaDevices: { getUserMedia: async asked => { seen.asked.push(plain(asked)); await camera(); return { getTracks: () => [{ stop: () => seen.stopped++ }] }; } } },
        URL: { createObjectURL: file => { seen.links.push(file); return 'blob:photo'; }, revokeObjectURL: link => seen.freed.push(link) },
        Image: class {
            set src(link) { this.link = link; [this.naturalWidth, this.naturalHeight] = photo ?? []; setTimeout(() => (photo ? this.onload() : this.onerror()), 0); }
        },
    });
    if (native) page.BarcodeDetector = class {
        static getSupportedFormats = typeof native === 'function' ? native : async () => native;
        async detect(picture) { seen.detected++; seen.pictures.push(picture); return read().map(rawValue => ({ rawValue, format: 'code_128' })); }
    };
    page.document.createElement = tag => {
        if (tag === 'canvas') {
            seen.canvases++;
            return { getContext: () => ({ drawImage: (_from, _x, _y, width, height) => seen.pictures.push([width, height]), getImageData: (_x, _y, width, height) => ({ width, height }) }) };
        }
        return { tag };
    };
    page.document.head = {
        appendChild(script) {
            seen.scripts.push([script.tag, script.src]);
            seen.answer = () => {
                const how = typeof zbar === 'function' ? zbar() : zbar;
                if (how === 'fails') { script.onerror(); return; }
                if (how === 'loads') page.zbarWasm = { scanImageData: async () => read().map(text => ({ typeName: 'ZBAR_CODE128', decode: () => text })) };
                script.onload();
            };
            if (!held) setTimeout(seen.answer, 0);
        },
    };
    const video = { readyState: 4, videoWidth: 1920, videoHeight: 1080, srcObject: null, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, async play() { seen.played = true; } };
    const scan = options => { const got = { texts: [], errors: [] }; return Object.assign(got, page.BarcodeScanner.scanFromVideo(video, { onResult: text => got.texts.push(text), onError: error => got.errors.push(error.message), ...options })); };
    return { page, seen, video, scan, photo: () => page.BarcodeScanner.scanFromImageFile('the file') };
}
const LIBRARY = ['script', '/lib/zbar-wasm/index.js'];

test('the browser\'s own reader is taken when it reads barcodes: the library is not loaded', async () => {
    const { seen, video, scan } = browser({ native: ['code_128'], codes: () => ['SKU-1'] });
    const got = scan();
    await until(() => got.texts.length);
    assert.deepEqual([got.texts, got.errors, seen.scripts, seen.detected, seen.pictures[0] === video], [['SKU-1'], [], [], 3, true]);
    assert.deepEqual(seen.asked, [{ video: { facingMode: { ideal: 'environment' } } }], 'the camera at the back, where there is one');
    assert.deepEqual([video.attributes.playsinline, seen.played], ['true', true]);
    assert.deepEqual([seen.stopped, video.srcObject], [1, null], 'the camera is off after a code');
});

test('without a reader of its own, or with one that knows no barcodes, the browser gets the library, once', async () => {
    for (const [what, native] of Object.entries({ none: undefined, 'only QR': ['qr_code'], 'none that works': async () => { throw new Error('no'); } })) {
        const { seen, scan } = browser({ native, codes: () => ['SKU-2'] });
        for (let i = 1; i <= 2; i++) {
            const got = scan();
            await until(() => got.texts.length);
            assert.deepEqual([got.texts, got.errors, seen.stopped], [['SKU-2'], [], i], what);
        }
        assert.deepEqual([seen.scripts, seen.canvases, seen.detected], [[LIBRARY], 1, 0], what);
        assert.deepEqual(seen.pictures[0], [640, 360], 'a picture of the camera is made smaller');
    }
});

test('a library that cannot be loaded is told, and the camera goes off', async () => {
    for (const [zbar, message] of [['fails', 'Could not load the barcode engine.'], ['empty', 'Barcode engine unavailable.']]) {
        const { seen, video, scan } = browser({ zbar });
        const got = scan();
        await until(() => got.errors.length);
        assert.deepEqual([got.errors, got.texts, seen.stopped, video.srcObject], [[message], [], 1, null]);
    }
});

test('the library is asked for again after it could not be loaded', async () => {
    const answers = ['fails', 'empty', 'loads'];
    const { seen, photo, scan } = browser({ zbar: () => answers.shift(), codes: () => ['SKU-3'] });
    const got = scan();
    await until(() => got.errors.length);
    await assert.rejects(photo());
    assert.equal(await photo(), 'SKU-3', 'the connection is back');
    assert.equal(await photo(), 'SKU-3');
    assert.deepEqual(seen.scripts, [LIBRARY, LIBRARY, LIBRARY], 'and once it is there, not any more');
});

test('a camera that is refused is told once', async () => {
    const { seen, video, scan } = browser({ native: ['ean_13'], camera: async () => { throw new Error('Permission denied'); } });
    const got = scan();
    await until(() => got.errors.length);
    await later();
    assert.deepEqual([got.errors, got.texts, seen.detected, video.srcObject], [['Permission denied'], [], 0, null]);
});

test('stopped before the camera answers: it goes off at once, nothing is read or told', async () => {
    let answer;
    const { seen, video, scan } = browser({ native: ['ean_13'], codes: () => ['SKU-3'], camera: () => new Promise(done => { answer = done; }) });
    const got = scan();
    await until(() => answer);
    got.stop();
    answer();
    await until(() => seen.stopped);
    await later();
    assert.deepEqual([got.texts, got.errors, seen.stopped, seen.detected, video.srcObject, seen.played], [[], [], 1, 0, null, undefined]);
});

test('stopped while the library loads or a picture is read: nothing more comes of it', async () => {
    const slow = browser({ held: true, codes: () => ['SKU-4'] }), loading = slow.scan();
    await until(() => slow.seen.scripts.length);
    loading.stop();
    slow.seen.answer();
    await later();
    assert.deepEqual([loading.texts, loading.errors, slow.seen.pictures, slow.seen.stopped], [[], [], [], 1]);

    // In the third picture, with which the code would count
    for (const continuous of [true, false]) {
        const { seen, scan } = browser({ native: ['ean_13'], codes: () => { if (seen.detected === 3) got.stop(); return ['SKU-4']; } }), got = scan({ continuous });
        await until(() => seen.stopped);
        await new Promise(done => setTimeout(done, 80));
        assert.deepEqual([got.texts, got.errors, seen.detected, seen.stopped], [[], [], 3, 1], `continuous: ${continuous}`);
    }
});

test('two labels in one picture: the second does not count when the first one switches the camera off', async () => {
    for (const [stops, texts] of [[true, ['SKU-4']], [false, ['SKU-4', 'SKU-5']]]) {
        const { seen, scan } = browser({ native: ['ean_13'], codes: () => ['SKU-4', 'SKU-5'] }), read = [];
        const got = scan({ continuous: true, onResult: text => { read.push(text); if (stops) got.stop(); } });
        await until(() => read.length);
        await later();
        assert.deepEqual([read, got.errors, seen.stopped], [texts, [], stops ? 1 : 0]);
        got.stop();
    }
});

test('a camera without a picture yet is asked again with the next one, and a picture that cannot be read is passed over', async () => {
    let failures = 2;
    const { seen, video, scan } = browser({ native: ['ean_13'], codes: () => (failures-- > 0 ? new Error('busy') : ['SKU-5']) });
    video.readyState = 1;
    const got = scan();
    await until(() => seen.pages.length === 1);
    Object.assign(video, { readyState: 4, videoWidth: 0 });
    seen.pages[0]();
    await until(() => seen.pages.length === 2);
    assert.equal(seen.detected, 0, 'a picture without a width is none');
    video.videoWidth = 640;
    seen.pages[1]();
    await until(() => got.texts.length);
    assert.deepEqual([got.texts, got.errors, seen.detected], [['SKU-5'], [], 5]);
});

test('continuous can be a function: while it says no, the camera stops at the first code', async () => {
    for (const continuous of [() => false, false, undefined]) {
        const { seen, scan } = browser({ native: ['ean_13'], codes: () => ['SKU-6'] }), got = scan({ continuous });
        await until(() => got.texts.length);
        assert.equal(seen.stopped, 1);
    }
    for (const continuous of [() => true, true]) {
        const { seen, scan } = browser({ native: ['ean_13'], codes: () => ['SKU-6'] }), got = scan({ continuous });
        await until(() => seen.detected > 5);
        assert.deepEqual([got.texts, seen.stopped], [['SKU-6'], 0], 'held in front of a camera that stays on it counts once');
        got.stop();
        assert.equal(seen.stopped, 1);
    }
});

test('a photo: its first code, from either reader, and the link to the file is given back', async () => {
    for (const native of [['ean_13'], undefined]) {
        const one = browser({ native, codes: () => ['SKU-7', 'SKU-8'], photo: [4000, 1000] });
        assert.equal(await one.photo(), 'SKU-7');
        assert.deepEqual([one.seen.links, one.seen.freed], [['the file'], ['blob:photo']]);
        if (!native) assert.deepEqual(one.seen.pictures, [[1600, 400]], 'a photo is read with more detail than the camera');
        const none = browser({ native });
        await assert.rejects(none.photo(), { message: 'No barcode found.' });
        assert.deepEqual(none.seen.freed, ['blob:photo']);
    }
    const small = browser({ codes: () => ['SKU-9'], photo: [300, 200] });
    assert.equal(await small.photo(), 'SKU-9');
    assert.deepEqual(small.seen.pictures, [[300, 200]], 'a small one is not made larger');
});

test('a file that is no picture, and a photo without the library', async () => {
    const broken = browser({ native: ['ean_13'], photo: null });
    await assert.rejects(broken.photo(), { message: 'Could not load image.' });
    assert.deepEqual([broken.seen.freed, broken.seen.detected], [['blob:photo'], 0]);
    await assert.rejects(browser({ zbar: 'fails' }).photo(), { message: 'Could not load the barcode engine.' });
});
