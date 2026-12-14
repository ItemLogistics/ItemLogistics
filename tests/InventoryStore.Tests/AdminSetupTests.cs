using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class AdminSetupTests
{
    private readonly FakeUserRepository _users = new();
    private AuthenticationService Service() =>
        new(_users, new SilentActivityLogRepository(), new PlainHasher(), null!, null!, null!, null!);

    [Fact]
    public async Task Setup_CreatesTheFirstAdmin()
    {
        var admin = await Service().SetupAdminAsync("admin", null, "a password");

        Assert.Equal(UserRole.Admin, admin.Role);
        Assert.Single(_users.All);
    }

    [Fact]
    public async Task Setup_IsRefused_OnceThereIsAUser()
    {
        _users.All.Add(new User { Id = 1, Username = "staff", Role = UserRole.Staff });

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => Service().SetupAdminAsync("intruder", null, "a password"));

        Assert.Equal("staff", Assert.Single(_users.All).Username);
    }

    private sealed class PlainHasher : IPasswordHasher
    {
        public string Hash(string password) => password;
        public bool Verify(string password, string hash) => password == hash;
    }
}
