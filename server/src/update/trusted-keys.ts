// The public keys this release's updater and server trust for the NEXT update (docs/update-signing.md). Two slots:
//   current  the key the maintainer signs with now
//   next     the key that takes over at the next rotation, or null
// Each is null or { keyId: 'il-<year>-<n>', publicKey: '<base64 of the 32-byte Ed25519 public key>' }, on one line,
// as `node tools/sign-update.mjs keygen` prints it. Only public keys belong here, never a private key.
// release.yml refuses to build a release while both slots are empty, and refuses a build whose updater or
// server trusts any other key than these two (a test key injected with TEST_UPDATE_KEYS, for example).
// tools/sign-update.mjs and .forgejo/scripts/check-trusted-keys.mjs read this file as text, so keep the shape of the
// lines below.

export const TRUSTED_KEYS: {
    readonly current: { readonly keyId: string; readonly publicKey: string } | null;
    readonly next: { readonly keyId: string; readonly publicKey: string } | null;
} = {
    current: { keyId: 'il-2026-1', publicKey: 'Rk7nfnIdWXiIkpeOsSMnvwfKatGGpru015tV7TtV+as=' },
    next: null,
};
