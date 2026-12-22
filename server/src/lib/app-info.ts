// What the server knows about its own start (#65 steps 11 and 12): the Settings page shows it, the update check and the
// restart button read it. None of it is secret.
export interface AppInfo {
    readonly version: string;         // "26.1222.0735-il"; "dev" without --app
    readonly repository: string;      // "": not configured
    readonly proxy: { readonly enabled: boolean; readonly redirectToTls: boolean };
    readonly httpPort: number;
    readonly supervised: boolean;     // systemd starts it again
}
