// Unified barcode scanner used by the in-app modal, the SKU edit field, and the
// Terminal. It hides the decode engine behind a tiny API so every call site reads
// the same way:
//
//   var ctl = BarcodeScanner.scanFromVideo(videoEl, {
//       onResult: function (text) { ... },   // fires once, then the camera stops
//       onError:  function (err)  { ... },
//       continuous: function () { ... }      // optional: while true, the camera stays on and
//   });                                      // onResult(text, picture, near, format, counted) fires for each label
//                                            // shown (see sightings), with the codes in the picture when it counted,
//                                            // those read in the pictures of the last moment, its format, and those of
//                                            // the picture that have counted since they came into it
//   ctl.stop();                               // stop the camera + decode loop
//
//   BarcodeScanner.scanFromImageFile(file)    // -> Promise<text> (photo capture)
//
// Engine order: the browser's native BarcodeDetector first (fast, hardware backed,
// available on Android Chrome / Edge), then a zbar-wasm fallback for everything
// else (iOS Safari, desktop Firefox). Both beat the old ZXing-js port at reading
// 1D retail barcodes from a live camera.
(function () {
    'use strict';

    // Retail/inventory formats we care about, and those of serial number stickers (Code 39, Data Matrix). Names match the
    // BarcodeDetector spec. zbar reads all of them but Data Matrix, which needs a browser that knows it.
    var FORMATS = ['upc_a', 'upc_e', 'ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'data_matrix'];
    // zbar names the formats its own way (ZBAR_EAN13); the others as BarcodeDetector does. ISBN is an EAN-13. DataBar has
    // no name there: databar, databar_exp.
    var ZBAR = { I25: 'itf', EAN13: 'ean_13', ISBN13: 'ean_13', ISBN10: 'ean_13', EAN8: 'ean_8', UPCA: 'upc_a', UPCE: 'upc_e', CODE128: 'code_128', CODE39: 'code_39', QRCODE: 'qr_code' };
    function zbarFormat(type) { var name = String(type || '').replace(/^ZBAR_/, ''); return ZBAR[name] || name.toLowerCase(); }
    // A single camera picture can be misread, and the wrong number can even have a valid check digit. A code counts
    // once it was read this often, each time from a new picture. Not in a row: with two codes on a label, the
    // browser may report them in turns.
    var SAME_READS = 3;
    var NEXT_PICTURE_MS = 50;
    // Continuous (Scan several): a label held in front of the camera counts once. It counts again only after it was
    // not seen for this long, as when it was taken away and shown again. A label held still is read in nearly every
    // picture, so a gap this long does not happen while it is held; the next box from a pile is often shown within a second.
    var GONE_MS = 750;
    var ZBAR_URL = '/lib/zbar-wasm/index.js';

    // ── Native BarcodeDetector ─────────────────────────────────────────────
    // Resolves to a detector instance, or null if the platform can't do 1D codes.
    var _nativePromise = null;
    function getNativeDetector() {
        if (_nativePromise) return _nativePromise;
        _nativePromise = (function () {
            if (!('BarcodeDetector' in window)) return Promise.resolve(null);
            return window.BarcodeDetector.getSupportedFormats()
                .then(function (supported) {
                    var fmts = FORMATS.filter(function (f) { return supported.indexOf(f) !== -1; });
                    // A platform that only supports QR is useless for our barcodes; fall back.
                    if (fmts.indexOf('ean_13') === -1 && fmts.indexOf('code_128') === -1) return null;
                    return new window.BarcodeDetector({ formats: fmts });
                })
                .catch(function () { return null; });
        })();
        return _nativePromise;
    }

    // ── zbar-wasm fallback ─────────────────────────────────────────────────
    // Loaded on demand so the script (and its .wasm) only download when needed.
    var _zbarPromise = null;
    function getZbar() {
        if (_zbarPromise) return _zbarPromise;
        _zbarPromise = new Promise(function (resolve, reject) {
            if (window.zbarWasm) { resolve(window.zbarWasm); return; }
            var s = document.createElement('script');
            s.src = ZBAR_URL;
            s.async = true;
            s.onload = function () {
                window.zbarWasm ? resolve(window.zbarWasm) : reject(new Error(t('Barcode engine unavailable.')));
            };
            s.onerror = function () { reject(new Error(t('Could not load the barcode engine.'))); };
            document.head.appendChild(s);
        });
        return _zbarPromise;
    }

    // Draw a frame onto a reusable canvas and pull its pixels for zbar. The longest
    // edge is capped so big camera/photo frames stay fast to decode.
    var _canvas = null, _ctx = null;
    function toImageData(source, sw, sh, maxEdge) {
        if (!_canvas) {
            _canvas = document.createElement('canvas');
            _ctx = _canvas.getContext('2d', { willReadFrequently: true });
        }
        var scale = Math.min(1, maxEdge / Math.max(sw, sh));
        var w = Math.max(1, Math.round(sw * scale));
        var h = Math.max(1, Math.round(sh * scale));
        if (_canvas.width !== w) _canvas.width = w;
        if (_canvas.height !== h) _canvas.height = h;
        _ctx.drawImage(source, 0, 0, w, h);
        return _ctx.getImageData(0, 0, w, h);
    }

    // The labels seen by a camera that stays on. seen(texts, now): the codes read in one picture; returns those that
    // count now: read SAME_READS times since they came into the picture, and not counted since. A code not seen for
    // GONE_MS has left the picture, also a misread one: it starts again from nothing. near(): the codes read in the
    // pictures of the last GONE_MS, the label of a box turned in the hand that shows its maker's code now.
    // beside(text): the codes in the picture with this one: read in the same one, or in one since it was read before, as the
    // browser may report them in turns, one per picture (#68). A label that was gone when this code came is not.
    function sightings() {
        var codes = new Map();    // text -> { reads, last, counted, picture, before: the numbers of the last two pictures with it }
        var pictures = 0;
        return {
            seen: function (texts, now) {
                pictures++;
                codes.forEach(function (code, text) { if (now - code.last > GONE_MS) codes.delete(text); });
                var count = [];
                texts.filter(function (text, i) { return text && texts.indexOf(text) === i; }).forEach(function (text) {
                    var code = codes.get(text) || { reads: 0, counted: false };
                    code.reads++;
                    code.last = now;
                    code.before = code.picture || pictures;
                    code.picture = pictures;
                    codes.set(text, code);
                    if (!code.counted && code.reads >= SAME_READS) { code.counted = true; count.push(text); }
                });
                return count;
            },
            near: function () { return Array.from(codes.keys()); },
            beside: function (text) {
                var since = codes.get(text);
                return Array.from(codes.keys()).filter(function (other) {
                    var last = codes.get(other).picture;
                    return last === since.picture || last > since.before;
                });
            },
            counted: function (texts) { return texts.filter(function (text) { return codes.get(text).counted; }); }
        };
    }

    // ── Live video scanning ────────────────────────────────────────────────
    function scanFromVideo(videoEl, opts) {
        opts = opts || {};
        var onResult = opts.onResult || function () {};
        var onError  = opts.onError  || function () {};
        var stopped  = false;
        var rafId    = null;
        var stream   = null;
        var detector = null;   // native detector, when available
        var zbar     = null;   // zbar module, when falling back
        var reads    = new Map();   // text -> how often it was read
        var shown    = sightings();   // the same while the camera stays on
        function isContinuous() { return typeof opts.continuous === 'function' ? !!opts.continuous() : !!opts.continuous; }

        function cleanup() {
            stopped = true;
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
            if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
            if (videoEl) videoEl.srcObject = null;
        }

        function found(text) {
            if (stopped || !text) return;
            reads.set(text, (reads.get(text) || 0) + 1);
            if (reads.get(text) < SAME_READS) return;
            cleanup();
            onResult(text);
        }

        // The codes of one picture and their formats. Staying on, every label in it counts; otherwise the first one, and the
        // camera stops. opts.ignore: a code that was read already and does not stop it (#10).
        function picture(texts, formats) {
            if (stopped || !texts.length) return;
            if (!isContinuous()) { found(texts.filter(function (text) { return text !== opts.ignore; })[0]); return; }
            shown.seen(texts, Date.now()).forEach(function (text) {
                var beside = shown.beside(text);
                if (!stopped) onResult(text, beside, shown.near(), formats[texts.indexOf(text)], shown.counted(beside));
            });
        }

        function loop() {
            if (stopped) return;
            // Wait until the stream has real frames to read.
            if (videoEl.readyState < 2 || !videoEl.videoWidth) { rafId = requestAnimationFrame(loop); return; }
            var work;
            if (detector) {
                work = detector.detect(videoEl).then(function (codes) {
                    codes = codes || [];
                    picture(codes.map(function (c) { return c.rawValue; }), codes.map(function (c) { return c.format; }));
                });
            } else {
                var img = toImageData(videoEl, videoEl.videoWidth, videoEl.videoHeight, 640);
                work = zbar.scanImageData(img).then(function (syms) {
                    syms = syms || [];
                    picture(syms.map(function (s) { return s.decode(); }), syms.map(function (s) { return zbarFormat(s.typeName); }));
                });
            }
            // Errors mid-stream (a blurry frame, a busy decoder) are non-fatal; keep going.
            work.catch(function () {}).then(function () {
                if (!stopped) setTimeout(loop, NEXT_PICTURE_MS);
            });
        }

        navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } })
            .then(function (s) {
                if (stopped) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
                stream = s;
                videoEl.srcObject = s;
                videoEl.setAttribute('playsinline', 'true');
                return videoEl.play().catch(function () {});
            })
            .then(function () {
                if (stopped) return;
                return getNativeDetector();
            })
            .then(function (nat) {
                if (stopped) return;
                if (nat) { detector = nat; loop(); return; }
                return getZbar().then(function (z) { if (!stopped) { zbar = z; loop(); } });
            })
            .catch(function (err) { cleanup(); onError(err); });

        return { stop: cleanup };
    }

    // ── Still image (photo / file upload) scanning ─────────────────────────
    function scanFromImageFile(file) {
        var url = URL.createObjectURL(file);
        return new Promise(function (resolve, reject) {
            var img = new Image();
            img.onload = function () { resolve(img); };
            img.onerror = function () { reject(new Error('Could not load image.')); };
            img.src = url;
        })
        .then(function (image) {
            return getNativeDetector().then(function (nat) {
                if (nat) {
                    return nat.detect(image).then(function (codes) {
                        if (codes && codes.length) return codes[0].rawValue;
                        throw new Error('No barcode found.');
                    });
                }
                return getZbar().then(function (z) {
                    // Stills get a larger cap than live frames: a single decode can afford the detail.
                    var data = toImageData(image, image.naturalWidth, image.naturalHeight, 1600);
                    return z.scanImageData(data).then(function (syms) {
                        if (syms && syms.length) return syms[0].decode();
                        throw new Error('No barcode found.');
                    });
                });
            });
        })
        .finally(function () { URL.revokeObjectURL(url); });
    }

    window.BarcodeScanner = {
        scanFromVideo: scanFromVideo,
        scanFromImageFile: scanFromImageFile,
        sightings: sightings,
        zbarFormat: zbarFormat
    };
})();
