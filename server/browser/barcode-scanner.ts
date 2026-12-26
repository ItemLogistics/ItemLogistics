// Reading barcodes and QR codes with the camera or from a photo: for the scan window, the Terminal and the SKU of a new item.
//
//   const camera = BarcodeScanner.scanFromVideo(video, { onResult, onError });
//   camera.stop();
//       The first code that is sure (SAME_READS) goes to onResult, and the camera is off. With continuous it stays on, and onResult
//       comes for each label that is shown (sightings), with more about it: types/barcode-scanner.d.ts has all of it.
//   const text = await BarcodeScanner.scanFromImageFile(file);
//
// The browser's own reader (BarcodeDetector) does the work where it knows barcodes: it is the fastest one, but only some browsers
// have it (Chrome on Android). All others, such as Safari and Firefox, get the zbar library, loaded when it is first needed.
(() => {
    // Retail/inventory formats we care about, and those of serial number stickers (Code 39, Data Matrix). Names match the
    // BarcodeDetector spec. zbar reads all of them but Data Matrix, which needs a browser that knows it.
    const FORMATS = ['upc_a', 'upc_e', 'ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'data_matrix'];
    // zbar names the formats its own way (ZBAR_EAN13); the others as BarcodeDetector does. ISBN is an EAN-13. DataBar has
    // no name there: databar, databar_exp.
    const ZBAR: Readonly<Record<string, string>> = { I25: 'itf', EAN13: 'ean_13', ISBN13: 'ean_13', ISBN10: 'ean_13', EAN8: 'ean_8', UPCA: 'upc_a', UPCE: 'upc_e', CODE128: 'code_128', CODE39: 'code_39', QRCODE: 'qr_code' };
    const zbarFormat = (type: string): string => {
        const name = type.replace(/^ZBAR_/, '');
        return ZBAR[name] ?? name.toLowerCase();
    };
    // A single camera picture can be misread, and the wrong number can even have a valid check digit. A code counts
    // once it was read this often, each time from a new picture. Not in a row: with two codes on a label, the
    // browser may report them in turns.
    const SAME_READS = 3;
    const NEXT_PICTURE_MS = 50;
    // Continuous (Scan several): a label held in front of the camera counts once. It counts again only after it was
    // not seen for this long, as when it was taken away and shown again. A label held still is read in nearly every
    // picture, so a gap this long does not happen while it is held; the next box from a pile is often shown within a second.
    const GONE_MS = 750;
    // zbar gets a picture with at most this many pixels along its longer side: the camera sends many, a photo is read once
    const LIVE_EDGE = 640, PHOTO_EDGE = 1600;

    // ── The two readers ──────────────────────────────────────────────────────

    // null: the browser has none, or one that knows QR codes only
    const browserReader = async (): Promise<BarcodeReader | null> => {
        if (typeof BarcodeDetector === 'undefined') return null;
        const known = await BarcodeDetector.getSupportedFormats(), formats = FORMATS.filter(format => known.includes(format));
        if (!formats.some(format => format === 'ean_13' || format === 'code_128')) return null;
        const detector = new BarcodeDetector({ formats });
        return async picture => (await detector.detect(picture)).map(({ rawValue, format }) => ({ text: rawValue, format }));
    };

    const loadZbar = (): Promise<NonNullable<typeof zbarWasm>> => new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/lib/zbar-wasm/index.js';
        script.onload = () => {
            if (window.zbarWasm) resolve(window.zbarWasm);
            else reject(new Error(t('Barcode engine unavailable.')));
        };
        script.onerror = () => reject(new Error(t('Could not load the barcode engine.')));
        document.head.appendChild(script);
    });
    const zbarReader = async (): Promise<BarcodeReader> => {
        const zbar = await loadZbar(), canvas = document.createElement('canvas');
        const paper = canvas.getContext('2d', { willReadFrequently: true })!;
        return async (picture, longestEdge) => {
            const [fullWidth, fullHeight] = 'videoWidth' in picture ? [picture.videoWidth, picture.videoHeight] : [picture.naturalWidth, picture.naturalHeight];
            const smaller = Math.min(1, longestEdge / Math.max(fullWidth, fullHeight));
            const [width, height] = [fullWidth, fullHeight].map(edge => Math.max(1, Math.round(edge * smaller))) as [number, number];
            // A new size empties the canvas, also when it is the same one
            if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
            paper.drawImage(picture, 0, 0, width, height);
            const codes = await zbar.scanImageData(paper.getImageData(0, 0, width, height));
            return codes.map(code => ({ text: code.decode(), format: zbarFormat(code.typeName) }));
        };
    };

    // Looked for once, when something is to be read for the first time; again after the library could not be loaded
    let found: Promise<BarcodeReader> | undefined;
    const reader = (): Promise<BarcodeReader> => found ??= browserReader().catch(() => null).then(own => own ?? zbarReader())
        .catch(error => { found = undefined; throw error; });

    // The labels seen by a camera that stays on. seen(texts, now): the codes read in one picture; returns those that
    // count now: read SAME_READS times since they came into the picture, and not counted since. A code not seen for
    // GONE_MS has left the picture, also a misread one: it starts again from nothing. near(): the codes read in the
    // pictures of the last GONE_MS, the label of a box turned in the hand that shows its maker's code now.
    // beside(text): the codes in the picture with this one: read in the same one, or in one since it was read before, as the
    // browser may report them in turns, one per picture (#68). A label that was gone when this code came is not.
    const sightings = (): BarcodeSightings => {
        const codes = new Map<string, BarcodeSeen>();
        let pictures = 0;
        return {
            seen(texts, now) {
                pictures++;
                codes.forEach((code, text) => { if (now - code.last > GONE_MS) codes.delete(text); });
                const count: string[] = [];
                new Set(texts.filter(Boolean)).forEach(text => {
                    const code = codes.get(text) ?? { reads: 0, counted: false, last: now, picture: pictures, before: pictures };
                    code.reads++;
                    code.last = now;
                    code.before = code.picture;
                    code.picture = pictures;
                    codes.set(text, code);
                    if (!code.counted && code.reads >= SAME_READS) { code.counted = true; count.push(text); }
                });
                return count;
            },
            near: () => [...codes.keys()],
            beside(text) {
                const since = codes.get(text)!;
                return [...codes].filter(([, { picture }]) => picture === since.picture || picture > since.before).map(([other]) => other);
            },
            counted: texts => texts.filter(text => codes.get(text)!.counted),
        };
    };

    // ── The camera ───────────────────────────────────────────────────────────

    const release = (stream: MediaStream): void => stream.getTracks().forEach(track => track.stop());
    const pause = (ms: number): Promise<void> => new Promise(done => { setTimeout(done, ms); });

    const scanFromVideo = (video: HTMLVideoElement, options: BarcodeVideoOptions): BarcodeReading => {
        const reads = new Map<string, number>(), shown = sightings();
        let isOver = false, camera: MediaStream | null = null, waiting = 0;

        const stop = (): void => {
            isOver = true;
            if (waiting) cancelAnimationFrame(waiting);
            if (camera) release(camera);
            camera = video.srcObject = null;
        };
        const staysOn = (): boolean => !!(typeof options.continuous === 'function' ? options.continuous() : options.continuous);

        const take = (codes: BarcodeFound[]): void => {
            if (isOver || codes.length === 0) return;
            const texts = codes.map(code => code.text);
            if (staysOn()) {
                // Every label in the picture counts, until one of them switches the camera off
                for (const text of shown.seen(texts, Date.now())) {
                    const beside = shown.beside(text);
                    if (!isOver) options.onResult(text, beside, shown.near(), codes[texts.indexOf(text)]!.format, shown.counted(beside));
                }
                return;
            }
            // Only the first one, but for a code that was read already and does not stop the camera (#10)
            const text = texts.find(one => one !== options.ignore);
            if (!text) return;
            const times = (reads.get(text) ?? 0) + 1;
            reads.set(text, times);
            if (times < SAME_READS) return;
            stop();
            options.onResult(text);
        };

        const watch = async (read: BarcodeReader): Promise<void> => {
            while (!isOver) {
                if (video.readyState < 2 || !video.videoWidth) {    // no picture has come yet
                    await new Promise(done => { waiting = requestAnimationFrame(done); });
                    continue;
                }
                // One that cannot be read is no reason to stop: the next one follows
                await read(video, LIVE_EDGE).then(take).catch(() => {});
                await pause(NEXT_PICTURE_MS);
            }
        };
        const start = async (): Promise<void> => {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
            if (isOver) return release(stream);
            camera = video.srcObject = stream;
            video.setAttribute('playsinline', 'true');    // Safari on an iPhone would play it full screen
            await video.play().catch(() => {});
            if (!isOver) await watch(await reader());
        };
        start().catch(error => {
            stop();
            options.onError(error);
        });
        return { stop };
    };

    // ── A photo ──────────────────────────────────────────────────────────────

    const pictureAt = (address: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
        const picture = new Image();
        picture.onload = () => resolve(picture);
        picture.onerror = () => reject(new Error('Could not load image.'));
        picture.src = address;
    });
    const scanFromImageFile = async (file: Blob): Promise<string> => {
        const address = URL.createObjectURL(file);
        try {
            const picture = await pictureAt(address), read = await reader(), [first] = await read(picture, PHOTO_EDGE);
            if (!first) throw new Error('No barcode found.');
            return first.text;
        } finally {
            URL.revokeObjectURL(address);
        }
    };

    window.BarcodeScanner = { scanFromVideo, scanFromImageFile, sightings, zbarFormat };
})();
