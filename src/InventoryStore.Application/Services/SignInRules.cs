using System.Security.Cryptography;
using InventoryStore.Domain.Entities;

namespace InventoryStore.Application.Services;

/// <summary>
/// How long a sign-in lasts, and when the account behind it no longer allows it. The cookie carries the account's
/// stamp from the moment of the sign-in; every change of the password, the role or the suspension gives the account
/// a new stamp, and that ends all sign-ins made before, on every device.
/// </summary>
public static class SignInRules
{
    public const string StampClaimType = "stamp";

    // Without "Stay signed in": a session cookie, as before.
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromHours(8);

    // With "Stay signed in": 30 days from the last use.
    public static readonly TimeSpan StayLifetime = TimeSpan.FromDays(30);

    // A lasting sign-in is renewed when it is older than this, so it lasts 30 days from the last use
    // without a new cookie on every request.
    public static readonly TimeSpan RenewAfter = TimeSpan.FromHours(1);

    public static string NewStamp() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16));

    /// <summary>
    /// Whether a sign-in with this stamp still counts for the account. An account without a stamp has not changed
    /// since stamps exist, and matches sign-ins without one.
    /// </summary>
    public static bool Allows(User? user, string? stamp) =>
        user is { IsActive: true } && string.Equals(user.SecurityStamp ?? "", stamp ?? "", StringComparison.Ordinal);

    public static bool ShouldRenew(bool stay, DateTimeOffset? issued, DateTimeOffset now) =>
        stay && issued is { } at && now - at >= RenewAfter;

    /// <summary>
    /// Whether the account found under the cookie's id is still the one that signed in. After a restore of an older
    /// backup, a removed account's id can be given to a new account: the username tells them apart.
    /// </summary>
    public static bool IsSameAccount(User? user, string? username) =>
        user is { IsActive: true } && string.Equals(user.Username, username, StringComparison.Ordinal);

    /// <summary>
    /// What to do with a sign-in cookie when it is used: the account found under its id (null if deleted or
    /// suspended), what the cookie says, and the times of the cookie.
    /// </summary>
    public static SignInCheck Check(User? user, SignInClaims claims, bool stay, DateTimeOffset? issued, DateTimeOffset now)
    {
        if (!IsSameAccount(user, claims.Username) || !Allows(user, claims.Stamp))
            return SignInCheck.Reject;
        // The stamp matches, but the name shown (or a role changed directly in the database) may differ
        if (claims.Name != user!.DisplayName || claims.Role != user.Role.ToString())
            return SignInCheck.Replace;
        return ShouldRenew(stay, issued, now) ? SignInCheck.Renew : SignInCheck.Keep;
    }
}

/// <summary>What a sign-in cookie says about its account.</summary>
public sealed record SignInClaims(string? Username, string? Stamp, string? Name, string? Role);

public enum SignInCheck
{
    // The sign-in counts as it is
    Keep,
    // It counts, and a new cookie extends a lasting sign-in
    Renew,
    // It counts, but carries an old name or role: a new cookie with the current ones
    Replace,
    // It no longer counts: signed out
    Reject
}
