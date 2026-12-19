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

    // The change gives the account a new stamp, which ends the sign-ins made before (Node compares the stamps).
    // Returns the new stamp.
    private async Task<string?> AssertEndsSignIns(int id, Func<AuthenticationService, Task> change)
    {
        var before = await Stamp(id);
        await Auth(change);
        var after = await Stamp(id);
        Assert.False(string.IsNullOrEmpty(after));
        Assert.NotEqual(before, after);
        return after;
    }

    // A change made in Settings returns the stamp it wrote: this device's sign-in takes it (NodeSessions.KeepAsync)
    [Fact]
    public async Task ANewPassword_FromSettingsOrByAnAdmin_EndsSignIns()
    {
        string? written = null;
        Assert.Equal(await AssertEndsSignIns(_staff, async a => written = await a.ResetUserPasswordAsync(_staff, "new password")), written);
    }

    [Fact]
    public async Task TheServerAdminReset_EndsTheAdminsSignIns() =>
        // reset-admin-password.sh reaches this through /api/local/reset-admin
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
        var whileSuspended = await AssertEndsSignIns(_staff, a => a.SetUserSuspendedAsync(_staff, true));
        Assert.False((await Account(_staff))!.IsActive);

        await Auth(a => a.SetUserSuspendedAsync(_staff, false));
        var reactivated = await Account(_staff);
        Assert.True(reactivated!.IsActive);
        Assert.NotEqual(before, reactivated.SecurityStamp);
        Assert.NotEqual(whileSuspended, reactivated.SecurityStamp);
    }

    [Theory]
    [InlineData(UserRole.Viewer, true)] // a new role
    [InlineData(UserRole.Staff, false)] // suspended in the edit form
    public async Task ANewRoleOrASuspension_EndsSignIns(UserRole role, bool active)
    {
        string? written = null;
        Assert.Equal(await AssertEndsSignIns(_staff, async a => written = await a.UpdateUserAsync(_staff, new UpdateUserDto("Sam", null, null, role, active))), written);
    }

    [Fact]
    public async Task ANewNameOrEmail_KeepsSignIns()
    {
        await Auth(a => a.ResetUserPasswordAsync(_staff, "new password"));
        var before = await Stamp(_staff);

        Assert.Null(await Auth(a => a.UpdateUserAsync(_staff, new UpdateUserDto("Samuel", "Smith", "sam@example.test", UserRole.Staff, true))));

        Assert.Equal(before, await Stamp(_staff));
        Assert.Equal("Samuel Smith", (await Account(_staff))!.DisplayName);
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
        Assert.Null(await Account(_staff));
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
}
