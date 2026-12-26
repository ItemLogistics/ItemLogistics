/** Which way the app can be installed here. */
declare function pwaInstallKind(device: PwaDevice): 'installed' | 'prompt' | 'http' | 'ios' | 'other';
/** "Install as app" in the user menu */
declare function installApp(): Promise<void> | void;

interface PwaDevice {
    /** It runs as the app already. */
    standalone: boolean;
    secure: boolean;
    /** The browser installs it at once. */
    prompt: boolean;
    ios: boolean;
    android: boolean;
}

/** What a browser gives that can install the page at once */
interface PwaPromptEvent extends Event {
    prompt(): Promise<unknown>;
    readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
/** Safari says itself whether the page runs as the app. */
interface PwaNavigator extends Navigator {
    readonly standalone?: boolean;
}
/** pwaBusy: the form is on its way, or waits for the answer whether it can go. */
interface PwaForm extends HTMLFormElement {
    pwaBusy?: boolean;
}
