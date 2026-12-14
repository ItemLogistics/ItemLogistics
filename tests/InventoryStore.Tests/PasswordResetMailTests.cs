using System.Net;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Tests.Fakes;

namespace InventoryStore.Tests;

public class PasswordResetMailTests
{
    private readonly Mailbox _mailbox = new();
    private readonly Tokens _tokens = new();
    private readonly Settings _settings = new();

    private Task<bool> Request(string from, string user = "admin")
    {
        var users = new FakeUserRepository();
        users.All.Add(new User { Id = 1, Username = "admin", Email = "admin@example.test", IsActive = true });
        return new AuthenticationService(users, new SilentActivityLogRepository(), null!, null!, _tokens, _mailbox, _settings)
            .RequestPasswordResetAsync(user, new Uri(from));
    }

    [Theory]
    [InlineData("http://evil.example")]
    [InlineData("http://localhost.evil.example")]
    [InlineData("http://localhost@evil.example")]
    [InlineData("http://203.0.113.9:5050")]
    [InlineData("http://invalid")]
    public async Task ARequestWithAForeignAddress_SendsNoMail(string from)
    {
        Assert.False(await Request(from));
        // The answer must not tell whether an account exists
        Assert.False(await Request(from, "nobody"));

        Assert.Empty(_mailbox.Sent);
        Assert.Equal(0, _tokens.Changes);
    }

    [Fact]
    public async Task FromThisComputer_TheLinkLeadsBackToIt()
    {
        Assert.True(await Request("http://localhost:5050"));
        Assert.Contains("http://localhost:5050/Auth/ResetPassword?token=", Assert.Single(_mailbox.Sent));
    }

    [Fact]
    public async Task TheAddressFromSettings_AlwaysWins()
    {
        _settings.PublicBaseUrl = "https://inventory.example.com/";

        Assert.True(await Request("http://evil.example"));
        Assert.True(await Request("http://evil.example", "nobody"));

        var mail = Assert.Single(_mailbox.Sent);
        Assert.Contains("https://inventory.example.com/Auth/ResetPassword?token=", mail);
        Assert.DoesNotContain("evil", mail);
    }

    [Theory]
    [InlineData("localhost", true)]
    [InlineData("127.0.0.1", true)]
    [InlineData("[::1]", true)]
    [InlineData("192.168.1.5", true)]
    [InlineData("[::ffff:192.168.1.5]", true)]
    [InlineData("[fd00::5]", true)]
    [InlineData("STORE-PC", true)]
    [InlineData("store-pc.local", true)]
    [InlineData("store-pc.fritz.box", true)]
    [InlineData("192.168.1.66", false)]
    [InlineData("other-pc", false)]
    [InlineData("other-pc.fritz.box", false)]
    [InlineData("store-pc.evil.example", false)]
    [InlineData("fritz.box", false)]
    [InlineData("", false)]
    public void OnlyNamesAndAddressesOfThisComputer_Match(string host, bool expected) =>
        Assert.Equal(expected, OwnAddress.Matches(host, "Store-PC", ["fritz.box", "", null],
            [IPAddress.Parse("192.168.1.5"), IPAddress.Parse("fd00::5")]));

    private sealed class Mailbox : IEmailSender
    {
        public List<string> Sent { get; } = [];
        public Task<bool> IsConfiguredAsync() => Task.FromResult(true);
        public Task<EmailResult> SendAsync(string toEmail, string subject, string htmlBody, string? textBody, CancellationToken ct)
        {
            Sent.Add(htmlBody);
            return Task.FromResult(new EmailResult(true, null));
        }
    }

    private sealed class Tokens : IPasswordResetTokenRepository
    {
        public int Changes { get; private set; }
        public Task<PasswordResetToken> CreateAsync(PasswordResetToken token)
        {
            Changes++;
            return Task.FromResult(token);
        }
        public Task InvalidateAllForUserAsync(int userId)
        {
            Changes++;
            return Task.CompletedTask;
        }
        public Task<PasswordResetToken?> GetValidByHashAsync(string tokenHash) => throw new NotSupportedException();
        public Task MarkUsedAsync(int id) => throw new NotSupportedException();
    }

    private sealed class Settings : ISettingsService
    {
        public string? PublicBaseUrl { get; set; }
        public Task<string?> GetAsync(string key) =>
            Task.FromResult(key == ISettingsService.PublicBaseUrlSettingKey ? PublicBaseUrl : null);
        public Task SetAsync(string key, string? value) => throw new NotSupportedException();
        public Task<Dictionary<string, string?>> GetAllAsync() => throw new NotSupportedException();
    }
}
