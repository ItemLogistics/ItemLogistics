/** The sounds after a scan. */
declare var scanFeedback: ScanFeedback;

interface ScanFeedbackSound {
    /** Pitch in Hz (0: a pause) and length in ms */
    tones: [number, number][];
    /** As navigator.vibrate takes it */
    vibrate: number[];
}
/** What kind of sound a page makes; only Safari has it. */
interface ScanFeedbackNavigator extends Navigator {
    audioSession?: { type: string };
}
