using InventoryStore.Application.DTOs;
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

    // A new account follows the rules of the Setup page, whichever caller creates it.
    [Theory]
    [InlineData("", "", "Username must be at least 3 characters.")]
    [InlineData(null, null, "Username must be at least 3 characters.")]
    [InlineData("  ab  ", "a long password", "Username must be at least 3 characters.")]
    [InlineData("sam", "a", "Password must be at least 8 characters.")]
    [InlineData("sam", "1234567", "Password must be at least 8 characters.")]
    [InlineData("sam", null, "Password must be at least 8 characters.")]
    public async Task ANewUser_IsRefused_WithAShortNameOrPassword(string? username, string? password, string message)
    {
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => Service().CreateUserAsync(
            new CreateUserDto(username!, null, null, null, password!, UserRole.Staff)));

        Assert.Equal(message, error.Message);
        Assert.Empty(_users.All);
    }

    [Fact]
    public async Task ANewUser_IsCreated_WithTheTrimmedName()
    {
        var created = await Service().CreateUserAsync(new CreateUserDto(" sam ", null, null, null, "12345678", UserRole.Staff));

        Assert.Equal("sam", created.Username);
        Assert.Equal("sam", Assert.Single(_users.All).Username);
    }

    [Theory]
    [InlineData("abc", "12345678", null)]
    [InlineData(" ab ", "12345678", "Username must be at least 3 characters.")]
    [InlineData("abc", "1234567", "Password must be at least 8 characters.")]
    public void TheRules_AreTheSameForThePage(string username, string password, string? message) =>
        Assert.Equal(message, AuthenticationService.NewUserRefusal(username, password));

    private sealed class PlainHasher : IPasswordHasher
    {
        public string Hash(string password) => password;
        public bool Verify(string password, string hash) => password == hash;
    }
}
