// What the server knows about its own start (#65 steps 11 and 12; front/config.ts reads it): the Settings page shows it, the
// update check and the restart button read it. None of it is secret, and nothing secret may be added.
export interface AppInfo {
    readonly version: string;         // "1.0.0", between releases "1.0.1-dev.12.g0be5171e"; "dev" without a package
    readonly repository: string;      // "": not configured
    readonly proxy: { readonly enabled: boolean; readonly redirectToTls: boolean };
    readonly httpPort: number;
    readonly supervised: boolean;     // systemd starts it again
}
