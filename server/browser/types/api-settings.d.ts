// What the server gives the settings (server/src/modules/settings, updates, email, public-api, webhooks, audit, maintenance).

// ── Updates and certificates ─────────────────────────────────────────────────

/** What the updater on the server says about the last request, or about its last run. */
interface UpdaterAnswer {
    id?: string;
    /** update, cert, or null when the request was none of these */
    kind?: string | null;
    /** unreadable: nothing else is there */
    state?: 'running' | 'done' | 'unreadable';
    /** updated, changed, refused, failed, rolled-back ...; a newer updater may have others */
    result?: string | null;
    /** The reason (server/src/update/web-files.ts) */
    code?: string | null;
    from?: string | null;
    to?: string | null;
    needMb?: number | null;
    freeMb?: number | null;
    /** From when the next request is taken */
    next?: string | null;
    /** Its own sentence, English */
    message?: string | null;
    started?: string | null;
    finished?: string | null;
}

/** The last run at the server, also one from the terminal. */
interface UpdaterRun {
    command: string;
    result: string | null;
    from: string | null;
    to: string | null;
    finished: string | null;
}

/** An update that is on its way in the browser, or a request for a certificate. */
interface UpdaterRequest {
    id: string;
    kind: string | null;
    from: string | null;
    to: string | null;
    size: number | null;
    notes: string | null;
    /** Who sent the signature file */
    by: string | null;
    at: string;
    phase: 'accepted' | 'uploading' | 'checked' | 'requested' | 'withdrawn';
}

/** GET /api/updates/status; its fields only gain others, as a server of another version may answer. */
interface UpdaterStatus {
    version: string;
    here: { state: string; secure: boolean };
    upload: UpdaterRequest | null;
    /** The server has not begun, and takes the request back at until. */
    waiting: boolean;
    until: string | null;
    last: UpdaterAnswer | null;
    run: UpdaterRun | null;
}

/** POST /api/updates/signature */
interface UpdateAccepted {
    id: string;
    from: string;
    to: string;
    size: number;
    notes: string;
}

/** POST /api/updates/check */
interface ReleaseCheck {
    hasUpdate: boolean;
    latestVersion: string | null;
    releaseUrl: string | null;
    currentVersion: string;
}

// ── Database ────────────────────────────────────────────────────────────────

/** The answers of the handlers RestoreBackup and RestoreAnswer of /Settings: the page to go to */
interface RestoreAnswer {
    /** null: there is no answer to this sending */
    location?: string | null;
}

// ── Categories, tags and locations ───────────────────────────────────────────

/** An item in the window of a category, a tag or a location. */
interface PickedItem {
    id: number;
    name: string;
    sku: string | null;
}
/** The handler CategoryItemsJson of /Settings */
interface CategoryItems {
    inCategory: PickedItem[];
    others: (PickedItem & { category: string })[];
}
/** The handler TagItemsJson of /Settings */
interface TagItems {
    tagged: PickedItem[];
    others: PickedItem[];
}
/** The handler LocationItemsJson of /Settings */
interface LocationItems {
    atLocation: PickedItem[];
    others: (PickedItem & { location: string })[];
    /** Numbered pieces with their own shelf there */
    pieces?: { name: string; serialNumber: string }[];
}

/** What a click in a list of /Settings is answered (server/src/modules/settings/booking.ts bookClick). */
interface SettingsClick {
    success: boolean;
    /** Why not */
    error?: string;
}
/** The handler SetCheckPlace of /Settings */
interface CheckPlaceSet extends SettingsClick {
    message?: string;
    /** Refused, as these items have their usual place there; more: how many are not named */
    items?: { id: number; name: string }[];
    more?: number;
}

// ── Mail and messages ────────────────────────────────────────────────────────

/** GET /api/mail/settings */
interface MailSettings {
    smtp: { host: string; port: number; security: string; user: string; passwordSet: boolean };
    fromAddress: string;
    fromName: string;
}
/** GET /api/mail/notify */
interface MailNotify {
    /** Whether mail is set up */
    ready: boolean;
    roles: { role: string; on: boolean; people: number; withAddress: number }[];
    recipients: string;
    recipientsLocked: boolean;
    /** By event: checkout, checkin, lost, lowstock, login */
    events: Record<string, boolean>;
    summary: string;
    last: MailSent | null;
}
/** How the last mail did: when it was sent, or why it was not. */
interface MailSent {
    at: string | null;
    error: string | null;
}
/** POST /api/mail/test */
interface MailTested {
    ok: boolean;
    message: string;
}
/** POST /api/ntfy/test; code is 0 without an answer. */
interface NtfyTested {
    ok: boolean;
    code: number;
}

// ── API keys, webhooks and vendors ───────────────────────────────────────────

/** GET /api/apikeys */
interface ApiKeyRow {
    id: number;
    name: string;
    /** The beginning of the key */
    prefix: string;
    enabled: boolean;
    createdAt: string;
    lastUsedAt: string | null;
    rotatedAt: string | null;
    /** The key from before still works, until graceExpiresAt. */
    graceActive: boolean;
    graceExpiresAt: string | null;
}
/** POST /api/apikeys and /api/apikeys/{id}/rotate: the key is shown only now. */
interface ApiKeyMade {
    success: boolean;
    id: number;
    key: string;
    oldKeyValidUntil?: string | null;
}

/** GET /api/webhooks */
interface WebhookRow {
    id: number;
    url: string;
    /** all, or names with commas between them */
    events: string;
    enabled: boolean;
    lastStatus: string | null;
    lastSentAt: string | null;
    signed: boolean;
}
/** POST /api/webhooks/{id}/test */
interface WebhookTested {
    ok: boolean;
    status: number;
    error: string | null;
}

/** GET /api/vendors, /api/vendors/search and /api/vendors/{id} */
interface VendorRow {
    id: number;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
}

// ── The audit history ────────────────────────────────────────────────────────

/** POST /api/audit/check */
interface AuditChecked {
    sound: boolean;
    /** What was found, in the language of the page */
    lines: string[];
    checkedAt: string;
    facts: {
        entries: string;
        size: string;
        first: string | null;
        last: { id: number | string; at: string | null; hash: string } | null;
    };
}
