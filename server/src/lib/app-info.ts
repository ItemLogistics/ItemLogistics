export interface AppInfo {
    readonly version: string;         // "26.1222.0735-il"; "dev" without --app
    readonly repository: string;      // "": not configured
    readonly proxy: { readonly enabled: boolean; readonly redirectToTls: boolean };
    readonly httpPort: number;
    readonly supervised: boolean;     // systemd starts it again
}
