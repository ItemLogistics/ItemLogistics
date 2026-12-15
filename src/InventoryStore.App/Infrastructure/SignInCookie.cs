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
                await context.HttpContext.SignOutAsync(Scheme);
                break;
            case SignInCheck.Replace:
                context.ReplacePrincipal(Principal(user!));
                context.ShouldRenew = true;
                break;
            case SignInCheck.Renew:
                context.ShouldRenew = true;
                break;
        }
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
