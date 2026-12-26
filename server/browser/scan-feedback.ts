// "Scan several" (scan-several.js): a short beep and a short vibration for each scan the list took, two low beeps and a
// longer vibration for one it did not take (an unknown code, a kit, a scan while the list is locked). The sound is made
// here with Web Audio, nothing is loaded. It follows the device: as an "ambient" sound it is silent while an iPhone is
// set to silent and plays along with music instead of stopping it; elsewhere it follows the media volume. Vibration
// only where the browser can (not on iPhones). Several scans answered at once sound one after the other.
(function () {
    var VOLUME = 0.15;
    var GAP = 60;    // ms of quiet between two
    // tones: [pitch in Hz (0 = a pause), length in ms]; vibrate: as navigator.vibrate takes it
    var SOUNDS: Record<ScanSound, ScanFeedbackSound> = {
        ok: { tones: [[1760, 70]], vibrate: [35] },
        bad: { tones: [[330, 130], [0, 60], [330, 130]], vibrate: [90, 60, 90] }
    };
    var context: AudioContext | null = null;

    function audio(create: boolean) {
        if (!context && create) {
            var Context = window.AudioContext || window.webkitAudioContext;
            if (!Context) return null;
            try { if ((navigator as ScanFeedbackNavigator).audioSession) (navigator as ScanFeedbackNavigator).audioSession!.type = 'ambient'; } catch (e) { /* not on this browser */ }
            try { context = new Context(); } catch (e) { return null; }
        }
        // A browser lets a page sound only after a tap or a key; until then it holds the sound back
        if (context && context.state !== 'running' && context.resume) context.resume().catch(function () {});
        return context;
    }
    // Every tap and key may be the one that lets it sound (an iPhone wants it in the tap itself)
    ['pointerdown', 'touchend', 'keydown'].forEach(function (type) {
        document.addEventListener(type, function () { if (context) audio(false); }, true);
    });

    // How long a sound plays or its vibration runs, whichever is longer, in ms
    function length(sound: ScanFeedbackSound) {
        var sum = function (all: number[]) { return all.reduce(function (ms, n) { return ms + n; }, 0); };
        return Math.max(sum(sound.tones.map(function (tone) { return tone[1]; })), sum(sound.vibrate));
    }

    // One after the other: a sound starts only after the one before has ended, with a short pause, so that two never
    // play at once and a vibration never cuts off the one before. after(now, ms): how long the next one of ms waits.
    function queue() {
        var free = -Infinity;
        return function (now: number, ms: number) {
            var wait = Math.max(0, free - now);
            free = now + wait + ms + GAP;
            return wait;
        };
    }
    var after = queue();

    function play(kind: ScanSound) {
        var sound = SOUNDS[kind];
        if (!sound) return;
        var wait = after(Date.now(), length(sound));
        if (wait) setTimeout(function () { sounding(sound); }, wait); else sounding(sound);
    }

    function sounding(sound: ScanFeedbackSound) {
        try { if (navigator.vibrate) navigator.vibrate(sound.vibrate); } catch (e) { /* not allowed now */ }
        var ctx = audio(true);
        if (!ctx) return;
        var at = ctx.currentTime + 0.01;
        sound.tones.forEach(function (tone) {
            var length = tone[1] / 1000;
            if (tone[0]) {
                var osc = ctx!.createOscillator(), gain = ctx!.createGain();
                osc.type = 'square';
                osc.frequency.value = tone[0];
                // Softly in and out, so that it does not click
                gain.gain.setValueAtTime(0, at);
                gain.gain.linearRampToValueAtTime(VOLUME, at + 0.005);
                gain.gain.setValueAtTime(VOLUME, at + length - 0.01);
                gain.gain.linearRampToValueAtTime(0, at + length);
                osc.connect(gain);
                gain.connect(ctx!.destination);
                osc.start(at);
                osc.stop(at + length + 0.02);
            }
            at += length;
        });
    }

    window.scanFeedback = {
        SOUNDS: SOUNDS,
        play: play,
        queue: queue,
        length: length,
        // In a tap or a key, before the first scan: so that the first one sounds too
        wake: function () { audio(true); }
    };
}());
