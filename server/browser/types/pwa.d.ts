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
