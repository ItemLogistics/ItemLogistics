// app-config.js gives no names of its own: what it puts on window is in from-server.d.ts.

/** The block "app-config" of a page; a value that is missing is not set. */
interface AppConfigBlock {
    readonly tz?: string;
    readonly canManage?: boolean;
    readonly modules?: Readonly<Record<string, boolean>>;
    readonly currency?: string;
    readonly assetNumber?: string;
    readonly services?: typeof serviceNames;
}
