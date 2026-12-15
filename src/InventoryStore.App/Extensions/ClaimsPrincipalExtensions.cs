using System.Security.Claims;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Extensions;

internal static class ClaimsPrincipalExtensions
{
    // Holds the user's login handle (User.Username). Kept separate from ClaimTypes.Name, which
    // carries the friendly DisplayName used in the UI greeting.
    internal const string UsernameClaimType = "username";

    // Returns (userId, username) where username is the canonical login handle. Audit logs and
    // credential checks use this, so they are consistent regardless of whether a display name is set.
    internal static (int userId, string username) GetIdentity(this ClaimsPrincipal user)
    {
        var idStr = user.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? throw new InvalidOperationException("NameIdentifier claim is missing from the authenticated principal.");
        if (!int.TryParse(idStr, out var id))
            throw new InvalidOperationException($"NameIdentifier claim '{idStr}' is not a valid integer.");
        // Prefer the dedicated username claim; fall back to Name for cookies issued before it existed.
        var username = user.FindFirstValue(UsernameClaimType)
            ?? user.FindFirstValue(ClaimTypes.Name)
            ?? "Unknown";
        return (id, username);
    }

    // The account itself, not only its id (SignInRules.AccountKey). The cookie check puts the current one into the
    // principal on every request, so it is the account in the database, not the one of an old cookie.
    internal static string AccountKey(this ClaimsPrincipal user) =>
        user.FindFirstValue(SignInRules.AccountClaimType) ?? "";

    // The key under which a device keeps the account's open "Scan several" bookings (scan-list-core.js). The sign-out
    // forms name it, so that signing out forgets them.
    internal static string ScanKeepKey(this ClaimsPrincipal user) => "it-scan-open-" + user.AccountKey();
}
