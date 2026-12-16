using System.Security.Claims;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.App.Extensions;
using InventoryStore.Domain.Entities;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace InventoryStore.App.Infrastructure;

/// <summary>
/// The sign-in cookie: what it carries, how long it lasts, and the check against the database each time it is used.
/// </summary>
internal static class SignInCookie
{
    private const string Scheme = CookieAuthenticationDefaults.AuthenticationScheme;

    // Without "stay", a session cookie that ends with the browser or after 8 hours without use, as before.
    // With it, a cookie that survives closing the browser and lasts 30 days from the last use.
    internal static Task SignInAsync(HttpContext http, User user, bool stay)
    {
        var properties = new AuthenticationProperties { IsPersistent = stay };
        if (stay) properties.ExpiresUtc = DateTimeOffset.UtcNow.Add(SignInRules.StayLifetime);
        return http.SignInAsync(Scheme, Principal(user), properties);
    }

    // After the account was changed on this device on purpose (e.g. its own new password): this device stays
    // signed in with the new stamp, all others are signed out.
    internal static async Task RenewAsync(HttpContext http, IUserAuthService auth, int userId)
    {
        var current = await http.AuthenticateAsync(Scheme);
        if (!current.Succeeded) return;
        if (await auth.GetActiveUserAsync(userId) is { } user)
            await SignInAsync(http, user, current.Properties?.IsPersistent == true);
    }

    // After a restore the account behind this device may be another one, or have another password. This device stays
    // signed in only if its account is still there, active and under the same name; then with the restored stamp.
    // Returns false when it was signed out.
    internal static async Task<bool> KeepAfterRestoreAsync(HttpContext http, IUserAuthService auth)
    {
        var current = await http.AuthenticateAsync(Scheme);
        var principal = current.Principal ?? new ClaimsPrincipal();
        var user = int.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? await auth.GetActiveUserAsync(id)
            : null;
        if (current.Succeeded && SignInRules.IsSameAccount(user, principal.FindFirstValue(ClaimsPrincipalExtensions.UsernameClaimType)))
        {
            await SignInAsync(http, user!, current.Properties?.IsPersistent == true);
            return true;
        }
        await http.SignOutAsync(Scheme);
        return false;
    }

    // Runs each time a cookie comes in. A deleted or suspended account, another account under the same id, or a
    // stamp that no longer matches ends the sign-in at once. One read of the account by its key per request;
    // nothing is cached, so it takes effect at once. The decision itself is SignInRules.Check.
    // A cookie that no longer counts only fails its own request; the answer neither deletes nor renews it. The
    // browser may hold a newer cookie by then: a restore signs the restoring device in again while requests of its
    // other tabs are still on the way with the old cookie, and deleting that would sign the admin out. The old cookie
    // never counts again, as the stamp it carries is gone for good (a new random one, or a removed account; only an
    // old database file copied in by hand, outside the app, could bring it back); with no renewal it also runs out.
    // Only renewals decided here are written (SlidingExpiration is off, Program.cs), and only if the account still
    // allows them when the answer starts (RecheckRenewal). Signing out by hand still deletes the cookie (Logout).
    internal static async Task ValidateAsync(CookieValidatePrincipalContext context)
    {
        var principal = context.Principal ?? new ClaimsPrincipal();
        var auth = context.HttpContext.RequestServices.GetRequiredService<IUserAuthService>();
        var user = int.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? await auth.GetActiveUserAsync(id)
            : null;
        var claims = new SignInClaims(principal.FindFirstValue(ClaimsPrincipalExtensions.UsernameClaimType),
            principal.FindFirstValue(SignInRules.StampClaimType), principal.FindFirstValue(ClaimTypes.Name),
            principal.FindFirstValue(ClaimTypes.Role), principal.FindFirstValue(SignInRules.AccountClaimType));

        switch (SignInRules.Check(user, claims, context.Properties.IsPersistent, context.Properties.IssuedUtc, DateTimeOffset.UtcNow))
        {
            case SignInCheck.Reject:
                context.RejectPrincipal();
                break;
            case SignInCheck.Replace:
                context.ReplacePrincipal(Principal(user!));
                context.ShouldRenew = true;
                RecheckRenewal(context.HttpContext, id, claims);
                break;
            case SignInCheck.Renew:
                context.ShouldRenew = true;
                RecheckRenewal(context.HttpContext, id, claims);
                break;
        }
    }

    // Set when a renewal no longer counts by the time its answer starts; Manager then does not write it.
    private const string RenewalEnded = "SignInCookie.RenewalEnded";

    // The cookie handler writes a renewal only when the answer starts, which can be after a restore or a new password
    // of this account gave it a new stamp. The renewal would carry the old stamp and, arriving after the answer that
    // signed this device in again, sign it out. So the account is read again then, from a scope of its own (the
    // request's one may hold the account as read before). The handler registered its own callback before this one,
    // and callbacks run in reverse order, so this one comes first. A failed read only skips the renewal.
    private static void RecheckRenewal(HttpContext http, int id, SignInClaims claims) =>
        http.Response.OnStarting(async () =>
        {
            try
            {
                await using var scope = http.RequestServices.GetRequiredService<IServiceScopeFactory>().CreateAsyncScope();
                var user = await scope.ServiceProvider.GetRequiredService<IUserAuthService>().GetActiveUserAsync(id);
                if (SignInRules.Check(user, claims, false, null, DateTimeOffset.UtcNow) != SignInCheck.Reject) return;
            }
            catch (Exception)
            {
                // Not renewed this time; if the cookie still counts, a later request renews it
            }
            http.Items[RenewalEnded] = true;
        });

    // The cookie handler's way of writing the cookie (options.CookieManager), without a renewal that RecheckRenewal
    // found ended. A sign-in or sign-out writes its cookie before the answer starts, so it is never held back.
    internal sealed class Manager : ICookieManager
    {
        private readonly ChunkingCookieManager _inner = new();

        public string? GetRequestCookie(HttpContext context, string key) => _inner.GetRequestCookie(context, key);

        public void AppendResponseCookie(HttpContext context, string key, string? value, CookieOptions options)
        {
            if (!context.Items.ContainsKey(RenewalEnded)) _inner.AppendResponseCookie(context, key, value, options);
        }

        public void DeleteCookie(HttpContext context, string key, CookieOptions options) =>
            _inner.DeleteCookie(context, key, options);
    }

    private static ClaimsPrincipal Principal(User user) => new(new ClaimsIdentity(
    [
        new(ClaimTypes.NameIdentifier, user.Id.ToString()),
        new(ClaimTypes.Name, user.DisplayName),
        new(ClaimsPrincipalExtensions.UsernameClaimType, user.Username),
        new(ClaimTypes.Role, user.Role.ToString()),
        new(SignInRules.StampClaimType, user.SecurityStamp ?? ""),
        new(SignInRules.AccountClaimType, SignInRules.AccountKey(user))
    ], Scheme));
}
