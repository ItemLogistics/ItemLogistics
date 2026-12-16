using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Infrastructure.Security;

namespace InventoryStore.Tests;

// What happens to a sign-in cookie each time it is used, and where the keys of the cookies come from.
public class SignInCheckTests : IDisposable
{
    private static readonly DateTimeOffset Now = new(2026, 12, 15, 12, 0, 0, TimeSpan.Zero);
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"signin-keys-{Guid.NewGuid():N}");

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }

    private static User Sam(string? stamp = "S1") => new()
    {
        Id = 2, Username = "sam", FirstName = "Sam", Role = UserRole.Staff, IsActive = true, SecurityStamp = stamp,
        CreatedAt = new DateTime(2026, 3, 1, 8, 30, 0, DateTimeKind.Utc)
    };

    private static SignInClaims CookieOf(User user) =>
        new(user.Username, user.SecurityStamp, user.DisplayName, user.Role.ToString(), SignInRules.AccountKey(user));

    private static SignInCheck Check(User? user, SignInClaims cookie, bool stay = false, double hoursOld = 0) =>
        SignInRules.Check(user, cookie, stay, Now.AddHours(-hoursOld), Now);

    [Fact]
    public void AnUnchangedAccount_KeepsItsSignIn()
    {
        Assert.Equal(SignInCheck.Keep, Check(Sam(), CookieOf(Sam())));
        Assert.Equal(SignInCheck.Keep, Check(Sam(), CookieOf(Sam()), stay: false, hoursOld: 1));
        Assert.Equal(SignInCheck.Keep, Check(Sam(), CookieOf(Sam()), stay: false, hoursOld: 3.9));
        Assert.Equal(SignInCheck.Keep, Check(Sam(), CookieOf(Sam()), stay: true, hoursOld: 0.5));
    }

    [Fact]
    public void ALastingSignIn_IsRenewedOnceItIsAnHourOld()
    {
        Assert.Equal(SignInCheck.Renew, Check(Sam(), CookieOf(Sam()), stay: true, hoursOld: 1));
        Assert.Equal(SignInCheck.Renew, Check(Sam(), CookieOf(Sam()), stay: true, hoursOld: 24 * 20));
    }

    // All renewal is decided here: the session cookie as ASP.NET Core's own sliding renewal did, once half of its
    // 8 hours have passed (that one is off, as it also renewed cookies that no longer count)
    [Fact]
    public void ASessionSignIn_IsRenewedOnceHalfOfItsLifetimeHasPassed()
    {
        Assert.Equal(TimeSpan.FromHours(4), SignInRules.SessionLifetime / 2);
        Assert.Equal(SignInCheck.Keep, Check(Sam(), CookieOf(Sam()), stay: false, hoursOld: 3.99));
        Assert.Equal(SignInCheck.Renew, Check(Sam(), CookieOf(Sam()), stay: false, hoursOld: 4));
        Assert.Equal(SignInCheck.Renew, Check(Sam(), CookieOf(Sam()), stay: false, hoursOld: 7.9));
        Assert.False(SignInRules.ShouldRenew(false, null, Now));
        Assert.False(SignInRules.ShouldRenew(true, null, Now));
    }

    // The same ages as the browser test rv-regression-age: kept, renewed, and past the lifetime the cookie handler
    // gives it (8 hours; 30 days with "Stay signed in"), after which it is no longer read at all
    [Theory]
    [InlineData(false, 1, SignInCheck.Keep)]
    [InlineData(false, 5, SignInCheck.Renew)]
    [InlineData(false, 7.9, SignInCheck.Renew)]
    [InlineData(true, 0.5, SignInCheck.Keep)]
    [InlineData(true, 2, SignInCheck.Renew)]
    [InlineData(true, 480, SignInCheck.Renew)]
    public void TheLifetimes_AreKeptOrRenewedAsBefore(bool stay, double hoursOld, SignInCheck expected)
    {
        Assert.Equal(expected, Check(Sam(), CookieOf(Sam()), stay, hoursOld));
        var lifetime = stay ? SignInRules.StayLifetime : SignInRules.SessionLifetime;
        Assert.True(TimeSpan.FromHours(hoursOld) < lifetime);
        Assert.True(TimeSpan.FromHours(stay ? 744 : 9) > lifetime);
        Assert.Equal(stay ? TimeSpan.FromDays(30) : TimeSpan.FromHours(8), lifetime);
    }

    [Fact]
    public void ACookieWithoutTheAccountKey_OrWithAnotherOne_GetsTheCurrentOne()
    {
        // Made before the key existed: still signed in, with a new cookie that carries it
        Assert.Equal(SignInCheck.Replace, Check(Sam(), CookieOf(Sam()) with { Account = null }));
        // The key of an account made at another moment under the same id and name
        var earlier = Sam();
        earlier.CreatedAt = earlier.CreatedAt.AddDays(-3);
        Assert.Equal(SignInCheck.Replace, Check(Sam(), CookieOf(earlier)));
        Assert.NotEqual(SignInRules.AccountKey(earlier), SignInRules.AccountKey(Sam()));
        Assert.Equal(SignInRules.AccountKey(Sam()), SignInRules.AccountKey(Sam()));
    }

    [Fact]
    public void ARequestAboutAList_FromAPageOfAnotherAccount_IsRefused()
    {
        var sam = SignInRules.AccountKey(Sam());
        Assert.False(MoveService.IsOtherAccount(sam, sam));
        Assert.True(MoveService.IsOtherAccount("3-" + sam.Split('-')[1], sam));
        Assert.True(MoveService.IsOtherAccount(sam.ToUpperInvariant() + "0", sam));
        // A caller that names no account (a script) books for the one signed in
        Assert.False(MoveService.IsOtherAccount(null, sam));
        Assert.False(MoveService.IsOtherAccount("", sam));
    }

    [Fact]
    public void ADeletedOrSuspendedAccount_EndsTheSignIn()
    {
        Assert.Equal(SignInCheck.Reject, Check(null, CookieOf(Sam()), stay: true, hoursOld: 2));
        var suspended = Sam();
        suspended.IsActive = false;
        Assert.Equal(SignInCheck.Reject, Check(suspended, CookieOf(Sam())));
    }

    [Fact]
    public void ANewStamp_EndsTheSignIn()
    {
        Assert.Equal(SignInCheck.Reject, Check(Sam("S2"), CookieOf(Sam("S1"))));
        Assert.Equal(SignInCheck.Reject, Check(Sam("S2"), CookieOf(Sam("S1")), stay: true, hoursOld: 2));
    }

    // A cookie that no longer counts stays in the browser (a newer one may be there already, see SignInCookie). Its age
    // and kind never make it count again, and it is never renewed, also past the session cookie's half-life.
    [Theory]
    [InlineData(false, 0)]
    [InlineData(false, 4)]
    [InlineData(false, 5)]
    [InlineData(false, 7.9)]
    [InlineData(true, 0.5)]
    [InlineData(true, 1)]
    [InlineData(true, 24 * 29)]
    public void ACookieThatNoLongerCounts_IsNeitherKeptNorRenewed(bool stay, double hoursOld)
    {
        var suspended = Sam();
        suspended.IsActive = false;
        Assert.Equal(SignInCheck.Reject, Check(null, CookieOf(Sam()), stay, hoursOld));
        Assert.Equal(SignInCheck.Reject, Check(suspended, CookieOf(Sam()), stay, hoursOld));
        Assert.Equal(SignInCheck.Reject, Check(Sam("S2"), CookieOf(Sam("S1")), stay, hoursOld));
        Assert.Equal(SignInCheck.Reject, Check(Sam(), CookieOf(Sam()) with { Username = "boss" }, stay, hoursOld));
    }

    [Fact]
    public void ACookieFromBeforeStamps_CountsOnlyWhileTheAccountHasNone()
    {
        var legacy = CookieOf(Sam()) with { Stamp = null };
        Assert.Equal(SignInCheck.Keep, Check(Sam(stamp: null), legacy));
        Assert.Equal(SignInCheck.Reject, Check(Sam(), legacy));
    }

    [Fact]
    public void AnotherAccountUnderTheSameId_EndsTheSignIn()
    {
        // After a restore, a new account can get the id of a removed one; both without a stamp is the worst case
        var boss = new User { Id = 2, Username = "boss", Role = UserRole.Admin, IsActive = true };
        var intern = new SignInClaims("intern", null, "intern", "Staff");
        Assert.Equal(SignInCheck.Reject, Check(boss, intern));
        Assert.Equal(SignInCheck.Reject, Check(boss, intern with { Username = null }));
        Assert.Equal(SignInCheck.Reject, Check(Sam(), CookieOf(Sam()) with { Username = "SAM" }));
    }

    [Fact]
    public void ANewNameOrRole_IsCarriedIntoTheCookie()
    {
        var renamed = Sam();
        renamed.LastName = "Smith";
        Assert.Equal(SignInCheck.Replace, Check(renamed, CookieOf(Sam())));

        // Only possible by changing the database by hand: the app gives a new stamp with a new role
        var promoted = Sam();
        promoted.Role = UserRole.Manager;
        Assert.Equal(SignInCheck.Replace, Check(promoted, CookieOf(Sam()), stay: true, hoursOld: 2));
    }

    [Fact]
    public void TheSameAccount_IsActiveAndHasTheSameUsername()
    {
        Assert.True(SignInRules.IsSameAccount(Sam(), "sam"));
        Assert.False(SignInRules.IsSameAccount(Sam(), "Sam"));
        Assert.False(SignInRules.IsSameAccount(Sam(), null));
        Assert.False(SignInRules.IsSameAccount(null, "sam"));
        var suspended = Sam();
        suspended.IsActive = false;
        Assert.False(SignInRules.IsSameAccount(suspended, "sam"));
    }

    [Fact]
    public void TheOldKeys_AreWhereAspNetKeptThemByDefault()
    {
        Assert.Equal(Path.Combine("C:/profile/AppData/Local", "ASP.NET", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder(true, "C:/profile/AppData/Local", "ignored", "ignored"));
        Assert.Null(SignInKeyFolder.DefaultFolder(true, "", "ignored", "ignored"));

        Assert.Equal(Path.Combine("/srv/local", "ASP.NET", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder(false, "ignored", "/srv/local", "/home/app"));
        Assert.Equal(Path.Combine("/home/app", ".aspnet", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder(false, "ignored", null, "/home/app"));
        Assert.Equal(Path.Combine("/home/app", ".aspnet", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder(false, "ignored", "", "/home/app"));
        Assert.Null(SignInKeyFolder.DefaultFolder(false, "ignored", null, null));
    }

    private (string old, string keys) Folders()
    {
        var old = Directory.CreateDirectory(Path.Combine(_root, "old")).FullName;
        var keys = Directory.CreateDirectory(Path.Combine(_root, SignInKeyFolder.Name)).FullName;
        File.WriteAllText(Path.Combine(old, "key-1.xml"), "one");
        File.WriteAllText(Path.Combine(old, "key-2.xml"), "two");
        File.WriteAllText(Path.Combine(old, "other.txt"), "not a key");
        return (old, keys);
    }

    [Fact]
    public void TheOldKeys_AreCopiedIntoAnEmptyFolder()
    {
        var (old, keys) = Folders();

        Assert.Equal(2, SignInKeyFolder.TakeOver(old, keys));

        Assert.Equal(["key-1.xml", "key-2.xml"], Directory.GetFiles(keys).Select(Path.GetFileName).Order());
        Assert.Equal("one", File.ReadAllText(Path.Combine(keys, "key-1.xml")));
        Assert.Equal(3, Directory.GetFiles(old).Length);
    }

    [Fact]
    public void TheOldKeys_AreNotCopiedOnceTheFolderHasAKey()
    {
        var (old, keys) = Folders();
        File.WriteAllText(Path.Combine(keys, "key-1.xml"), "new");

        Assert.Equal(0, SignInKeyFolder.TakeOver(old, keys));

        Assert.Single(Directory.GetFiles(keys));
        Assert.Equal("new", File.ReadAllText(Path.Combine(keys, "key-1.xml")));
    }

    [Fact]
    public void WithoutOldKeys_NothingHappens()
    {
        var (_, keys) = Folders();

        Assert.Equal(0, SignInKeyFolder.TakeOver(null, keys));
        Assert.Equal(0, SignInKeyFolder.TakeOver(Path.Combine(_root, "missing"), keys));
        Assert.Empty(Directory.GetFiles(keys));
    }
}
