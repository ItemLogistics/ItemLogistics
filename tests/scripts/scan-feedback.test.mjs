// The sounds and vibrations of "Scan several" (#8, scan-feedback.js), run with: node --test tests/scripts/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// scan-feedback.js in an empty page
function load(more = {}) {
    const page = { console, setTimeout, clearTimeout, Date, navigator: {}, ...more };
    page.window = page;
    page.document = { addEventListener() {} };
    vm.createContext(page);
    vm.runInContext(readFileSync(new URL('../../src/InventoryStore.App/wwwroot/js/scan-feedback.js', import.meta.url), 'utf8'), page);
    return page;
}
// Arrays of the page, comparable with those of the test
const plain = value => JSON.parse(JSON.stringify(value));

// Web Audio as far as it is used: what was played
function audio() {
    const tones = [];
    class AudioContext {
        constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
        createOscillator() { const osc = { frequency: {}, connect() {}, start: at => tones.push([osc.type, osc.frequency.value, at]), stop() {} }; return osc; }
        createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    }
    return { tones, AudioContext };
}

test('the sounds: one short high beep when taken, two low ones when not; vibration where there is one', async () => {
    const { tones, AudioContext } = audio(), vibrated = [], audioSession = { type: 'auto' };
    const { scanFeedback } = load({ AudioContext, navigator: { vibrate: pattern => vibrated.push(pattern), audioSession } });
    scanFeedback.play('ok');
    scanFeedback.play('bad');
    assert.deepEqual(tones.map(([, hz]) => hz), [1760], 'the second waits for the first');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.deepEqual(tones.map(([, hz]) => hz), [1760, 330, 330]);
    assert.deepEqual(plain(vibrated), [[35], [90, 60, 90]]);
    assert.equal(audioSession.type, 'ambient', 'silent while the phone is set to silent, music keeps playing');
    assert.ok([...Object.values(scanFeedback.SOUNDS)].every(s => s.tones.reduce((ms, [, length]) => ms + length, 0) <= 400), 'short');
});

test('sounds answered at once play one after the other, each after the one before and a short pause', () => {
    const { scanFeedback } = load();
    const after = scanFeedback.queue(), { ok, bad } = scanFeedback.SOUNDS;
    assert.deepEqual([scanFeedback.length(ok), scanFeedback.length(bad)], [70, 320], 'the sound is longer than the vibration');
    assert.deepEqual([after(1000, 320), after(1000, 70), after(1005, 320), after(5000, 70)], [0, 380, 505, 0]);
});

test('without Web Audio and vibration nothing fails', () => {
    const { scanFeedback } = load();
    scanFeedback.wake();
    scanFeedback.play('ok');
    scanFeedback.play('bad');
});
