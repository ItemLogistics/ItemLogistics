using System.Security.Cryptography;
using System.Text;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Tests.Fakes;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace InventoryStore.Tests;

// A sign-in carries the stamp of its account. Every change of the password, the role or the suspension
// gives the account a new stamp, which ends the sign-ins made before on all devices.
public class SignInStampTests : IAsyncLifetime
{
    private readonly StockDatabase _db = new();
    private int _admin, _staff;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        _admin = (await Auth(a => a.SetupAdminAsync("admin", null, "first password"))).Id;
        _staff = (await Auth(a => a.CreateUserAsync(new CreateUserDto("sam", "Sam", null, null, "staff password", UserRole.Staff)))).Id;
    }

    public async ValueTask DisposeAsync() => await _db.DisposeAsync();

    private Task<T> Auth<T>(Func<AuthenticationService, Task<T>> work) => _db.Use<IServiceProvider, T>(sp => work(NewAuth(sp)));

    private static AuthenticationService NewAuth(IServiceProvider sp) => new(
        sp.GetRequiredService<IUserRepository>(), sp.GetRequiredService<IActivityLogRepository>(),
        sp.GetRequiredService<IPasswordHasher>(), sp.GetRequiredService<IHostingMode>(),
        sp.GetRequiredService<IPasswordResetTokenRepository>(), null!, sp.GetRequiredService<ISettingsService>());

    private Task Auth(Func<AuthenticationService, Task> work) => Auth(async a => { await work(a); return true; });

    private Task<User?> Account(int id) => _db.Read(db => db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id));

    private async Task<string?> Stamp(int id) => (await Account(id))!.SecurityStamp;

    // Signs in "on another device" before the change and checks that this sign-in no longer counts after it.
    private async Task AssertEndsSignIns(int id, Func<AuthenticationService, Task> change)
    {
        var before = await Stamp(id);
        Assert.True(SignInRules.Allows(await Account(id), before));

        await Auth(change);

        var after = await Account(id);
        Assert.NotEqual(before, after!.SecurityStamp);
        Assert.False(SignInRules.Allows(after, before));
    }

    [Fact]
    public void ASignIn_CountsOnlyWithTheStampOfTheAccount()
    {
        var user = new User { IsActive = true, SecurityStamp = "A1" };
        Assert.True(SignInRules.Allows(user, "A1"));
        Assert.False(SignInRules.Allows(user, "B2"));
        Assert.False(SignInRules.Allows(user, ""));
        Assert.False(SignInRules.Allows(user, null));
        Assert.False(SignInRules.Allows(user, "a1"));
    }

    [Fact]
    public void AnAccountWithoutStamp_KeepsSignInsMadeBeforeStampsExisted()
    {
        var user = new User { IsActive = true };
        Assert.True(SignInRules.Allows(user, null));
        Assert.True(SignInRules.Allows(user, ""));
        Assert.False(SignInRules.Allows(user, "A1"));
    }

    [Fact]
    public void ASuspendedOrMissingAccount_HasNoSignIn()
    {
        Assert.False(SignInRules.Allows(new User { IsActive = false, SecurityStamp = "A1" }, "A1"));
        Assert.False(SignInRules.Allows(null, null));
    }

    [Fact]
    public void NewStamps_AreUnguessableAndDifferent()
    {
        var stamps = Enumerable.Range(0, 100).Select(_ => SignInRules.NewStamp()).ToHashSet();
        Assert.Equal(100, stamps.Count);
        Assert.All(stamps, s => Assert.Equal(32, s.Length));
    }

    [Theory]
    [InlineData(false, 120, false)] // a session cookie keeps the usual renewal after half of its 8 hours
    [InlineData(true, 10, false)]
    [InlineData(true, 59, false)]
    [InlineData(true, 60, true)]
    [InlineData(true, 60 * 24 * 20, true)]
    public void AStayingSignIn_IsRenewedOnUseOnceItIsAnHourOld(bool stay, int minutesOld, bool renew)
    {
        var now = new DateTimeOffset(2026, 12, 15, 12, 0, 0, TimeSpan.Zero);
        Assert.Equal(renew, SignInRules.ShouldRenew(stay, now.AddMinutes(-minutesOld), now));
        Assert.False(SignInRules.ShouldRenew(stay, null, now));
    }

    [Fact]
    public void TheLifetimes_AreThirtyDaysAndEightHours()
    {
        Assert.Equal(TimeSpan.FromDays(30), SignInRules.StayLifetime);
        Assert.Equal(TimeSpan.FromHours(8), SignInRules.SessionLifetime);
    }

    [Fact]
    public async Task ANewPassword_FromSettingsOrByAnAdmin_EndsSignIns() =>
        await AssertEndsSignIns(_staff, a => a.ResetUserPasswordAsync(_staff, "new password"));

    [Fact]
    public async Task TheTraysAdminReset_EndsTheAdminsSignIns() =>
        // The tray calls this directly, and through /api/local/reset-admin when it runs apart from the service
        await AssertEndsSignIns(_admin, a => a.ResetAdminPasswordAsync("new admin password"));

    [Fact]
    public async Task AResetByEmailLink_EndsSignIns()
    {
        const string token = "a-token-from-the-mail";
        await _db.Use<IPasswordResetTokenRepository>(t => t.CreateAsync(new PasswordResetToken
        {
            UserId = _staff,
            TokenHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))),
            ExpiresAt = DateTime.UtcNow.AddMinutes(30)
        }));

        await AssertEndsSignIns(_staff, async a => Assert.True(await a.ResetPasswordWithTokenAsync(token, "new password")));
    }

    [Fact]
    public async Task Suspending_EndsSignIns_AndReactivatingDoesNotBringThemBack()
    {
        var before = await Stamp(_staff);
        await AssertEndsSignIns(_staff, a => a.SetUserSuspendedAsync(_staff, true));
        Assert.Null(await Auth(a => a.GetActiveUserAsync(_staff)));

        var whileSuspended = await Stamp(_staff);
        await Auth(a => a.SetUserSuspendedAsync(_staff, false));
        var reactivated = await Account(_staff);
        Assert.True(reactivated!.IsActive);
        Assert.False(SignInRules.Allows(reactivated, before));
        Assert.False(SignInRules.Allows(reactivated, whileSuspended));
    }

    [Fact]
    public async Task ANewRole_EndsSignIns() =>
        await AssertEndsSignIns(_staff, a => a.UpdateUserAsync(_staff, new UpdateUserDto("Sam", null, null, UserRole.Viewer, true)));

    [Fact]
    public async Task SuspendingInTheEditForm_EndsSignIns() =>
        await AssertEndsSignIns(_staff, a => a.UpdateUserAsync(_staff, new UpdateUserDto("Sam", null, null, UserRole.Staff, false)));

    [Fact]
    public async Task ANewNameOrEmail_KeepsSignIns()
    {
        await Auth(a => a.ResetUserPasswordAsync(_staff, "new password"));
        var before = await Stamp(_staff);

        await Auth(a => a.UpdateUserAsync(_staff, new UpdateUserDto("Samuel", "Smith", "sam@example.test", UserRole.Staff, true)));

        Assert.Equal(before, await Stamp(_staff));
        Assert.Equal("Samuel Smith", (await Auth(a => a.GetActiveUserAsync(_staff)))!.DisplayName);
    }

    [Fact]
    public async Task SigningInAndCreatingAccounts_KeepTheStamp()
    {
        await Auth(a => a.ResetUserPasswordAsync(_staff, "staff password"));
        var before = await Stamp(_staff);

        Assert.NotNull(await Auth(a => a.ValidateCredentialsAsync("sam", "staff password")));
        await Auth(a => a.CreateUserAsync(new CreateUserDto("vic", null, null, null, "viewer password", UserRole.Viewer)));

        Assert.Equal(before, await Stamp(_staff));
    }

    [Fact]
    public async Task ADeletedAccount_HasNoSignIn()
    {
        await Auth(a => a.DeleteUserAsync(_staff));
        Assert.Null(await Auth(a => a.GetActiveUserAsync(_staff)));
    }

    [Fact]
    public async Task AnOlderDatabase_GetsTheColumn_AndItsSignInsStay()
    {
        await _db.Use<AppDbContext>(db => db.Database.ExecuteSqlRawAsync("ALTER TABLE Users DROP COLUMN SecurityStamp"));
        SqliteConnection.ClearAllPools();

        await _db.Use<DatabaseInitializer>(i => i.InitializeAsync());

        var staff = await Account(_staff);
        Assert.Null(staff!.SecurityStamp);
        Assert.True(SignInRules.Allows(staff, null));
        await AssertEndsSignIns(_staff, a => a.ResetUserPasswordAsync(_staff, "new password"));
    }

    [Fact]
    public async Task NewAccounts_GetTheirOwnStamp()
    {
        var admin = (await Stamp(_admin))!;
        var staff = (await Stamp(_staff))!;
        Assert.Equal(32, admin.Length);
        Assert.Equal(32, staff.Length);
        Assert.NotEqual(admin, staff);
    }

    // A restore brings back the ids given out at the time of the backup, so a new account can get the id of one that
    // the restore removed. That account's cookie must not count for the new one, even though it would carry its role.
    [Fact]
    public async Task ACookieOfAnAccountRemovedByARestore_DoesNotCountForANewAccountWithTheSameId()
    {
        var backup = Path.Combine(Path.GetTempPath(), $"signin-backup-{Guid.NewGuid():N}.db");
        try
        {
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
            var intern = await Auth(a => a.CreateUserAsync(new CreateUserDto("intern", null, null, null, "intern password", UserRole.Staff)));
            var account = (await Account(intern.Id))!;
            var cookie = new SignInClaims("intern", account.SecurityStamp, account.DisplayName, "Staff", SignInRules.AccountKey(account));
            var now = DateTimeOffset.UtcNow;
            Assert.Equal(SignInCheck.Keep, SignInRules.Check(account, cookie, true, now, now));

            await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));
            var boss = await Auth(a => a.CreateUserAsync(new CreateUserDto("boss", null, null, null, "boss password", UserRole.Admin)));

            Assert.Equal(intern.Id, boss.Id);
            var reused = await Auth(a => a.GetActiveUserAsync(boss.Id));
            Assert.Equal(SignInCheck.Reject, SignInRules.Check(reused, cookie, true, now, now));
            // A cookie from before stamps existed, and one that only takes the new name
            Assert.Equal(SignInCheck.Reject, SignInRules.Check(reused, cookie with { Stamp = null }, true, now, now));
            Assert.Equal(SignInCheck.Reject, SignInRules.Check(reused, cookie with { Username = "boss" }, true, now, now));
            Assert.False(SignInRules.IsSameAccount(reused, "intern"));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var file in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(backup) + "*")) File.Delete(file);
        }
    }

    // "Scan several" keeps a list under the account and refuses it from a page of another account. A new account that a
    // restore gives the id of a removed one, even under the same name, is another account.
    [Fact]
    public async Task ANewAccountWithTheIdAndNameOfARemovedOne_HasAnotherAccountKey()
    {
        var backup = Path.Combine(Path.GetTempPath(), $"signin-backup-{Guid.NewGuid():N}.db");
        try
        {
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
            var first = await Auth(a => a.CreateUserAsync(new CreateUserDto("lee", null, null, null, "lee password", UserRole.Staff)));
            var firstKey = SignInRules.AccountKey((await Account(first.Id))!);
            // Stable: read again, the same account has the same key
            Assert.Equal(firstKey, SignInRules.AccountKey((await Account(first.Id))!));

            await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));
            await Task.Delay(5, TestContext.Current.CancellationToken);
            var second = await Auth(a => a.CreateUserAsync(new CreateUserDto("lee", null, null, null, "lee password", UserRole.Staff)));
            var account = (await Account(second.Id))!;

            Assert.Equal(first.Id, second.Id);
            Assert.NotEqual(firstKey, SignInRules.AccountKey(account));
            Assert.True(MoveService.IsOtherAccount(firstKey, SignInRules.AccountKey(account)));
            // The cookie of the first one carries its key: it is replaced by the current account's, so the page and the
            // server see the account that is in the database now
            var cookie = new SignInClaims("lee", account.SecurityStamp, account.DisplayName, "Staff", firstKey);
            var now = DateTimeOffset.UtcNow;
            Assert.Equal(SignInCheck.Replace, SignInRules.Check(account, cookie, true, now, now));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var file in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(backup) + "*")) File.Delete(file);
        }
    }

    // A cookie that no longer counts is not deleted in the browser (SignInCookie), so it must never count again. A backup
    // made while it counted holds its stamp; a restore gives every account a new one, each time it is restored.
    [Fact]
    public async Task ACookieEndedByARestore_NeverCountsAgain_AlsoWhenTheDataItWasMadeWithComesBack()
    {
        var backup = Path.Combine(Path.GetTempPath(), $"signin-backup-{Guid.NewGuid():N}.db");
        try
        {
            var account = (await Account(_admin))!;
            var cookie = new SignInClaims("admin", account.SecurityStamp, account.DisplayName, "Admin", SignInRules.AccountKey(account));
            var now = DateTimeOffset.UtcNow;
            SignInCheck Check(User? user, bool stay = true, double hoursOld = 0) =>
                SignInRules.Check(user, cookie, stay, now.AddHours(-hoursOld), now);
            Assert.Equal(SignInCheck.Keep, Check(account));
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
            using (var copy = new SqliteConnection($"Data Source={backup};Mode=ReadOnly;Pooling=False"))
            {
                copy.Open();
                using var read = copy.CreateCommand();
                read.CommandText = $"SELECT SecurityStamp FROM Users WHERE Id = {_admin}";
                Assert.Equal(account.SecurityStamp, read.ExecuteScalar());
            }

            foreach (var round in Enumerable.Range(0, 3))
            {
                await _db.Use<DatabaseBackup>(b => b.RestoreAsync(backup));
                var restored = await Auth(a => a.GetActiveUserAsync(_admin));
                Assert.True(SignInRules.IsSameAccount(restored, "admin"));
                Assert.Equal(SignInCheck.Reject, Check(restored));
                Assert.Equal(SignInCheck.Reject, Check(restored, stay: true, hoursOld: 2));
                Assert.Equal(SignInCheck.Reject, Check(restored, stay: false, hoursOld: 2));
            }

            // A new sign-in counts
            var current = await Auth(a => a.GetActiveUserAsync(_admin));
            var fresh = cookie with { Stamp = current!.SecurityStamp };
            Assert.Equal(SignInCheck.Keep, SignInRules.Check(current, fresh, true, now, now));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var file in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(backup) + "*")) File.Delete(file);
        }
    }

    // The restore page signs this device in again from the restored account. What the request read before the
    // restore must not be handed out again.
    [Fact]
    public async Task AfterARestore_TheAccountIsReadFromTheRestoredData()
    {
        var backup = Path.Combine(Path.GetTempPath(), $"signin-backup-{Guid.NewGuid():N}.db");
        try
        {
            var inBackup = await Stamp(_admin);
            await _db.Use<DatabaseBackup>(b => b.CreateAsync(backup));
            await Auth(a => a.ResetUserPasswordAsync(_admin, "a newer password"));

            var (before, after) = await _db.Use<IServiceProvider, (string?, User?)>(async sp =>
            {
                var auth = NewAuth(sp);
                var before = (await auth.GetActiveUserAsync(_admin))!.SecurityStamp;
                await sp.GetRequiredService<DatabaseBackup>().RestoreAsync(backup);
                return (before, await auth.GetActiveUserAsync(_admin));
            });

            // Read again, not the old tracked account; and a restore gives every account a new stamp, so that sign-ins
            // the backup would bring back stay ended.
            Assert.NotEqual(inBackup, before);
            Assert.False(string.IsNullOrEmpty(after!.SecurityStamp));
            Assert.NotEqual(inBackup, after.SecurityStamp);
            Assert.NotEqual(before, after.SecurityStamp);
            Assert.True(SignInRules.IsSameAccount(after, "admin"));
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            foreach (var file in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(backup) + "*")) File.Delete(file);
        }
    }
}
