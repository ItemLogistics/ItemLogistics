using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

// A webhook goes out as an HTTP POST, so only http and https addresses can be saved.
public class WebhookUrlTests
{
    [Theory]
    [InlineData("https://example.com/hooks/inventory")]
    [InlineData("http://192.168.1.20:8080/hook")]
    [InlineData("  https://example.com/hook  ")]
    [InlineData("HTTPS://EXAMPLE.COM/hook")]
    public void AWebAddress_IsAccepted(string url) => Assert.Null(WebhookUrl.Refusal(url));

    [Theory]
    [InlineData("file:///etc/passwd")]
    [InlineData("ftp://example.com/hook")]
    [InlineData("javascript:alert(1)")]
    [InlineData("mailto:ops@example.com")]
    public void AnotherScheme_IsRefused(string url) =>
        Assert.Equal("The URL must start with http:// or https://.", WebhookUrl.Refusal(url));

    // Linux parses a bare path as a file URL, Windows does not parse it at all: refused either way
    [Fact]
    public void ABarePath_IsRefused() => Assert.NotNull(WebhookUrl.Refusal("/hooks/inventory"));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("example.com/hook")]
    [InlineData("hooks")]
    public void NoAbsoluteAddress_IsRefusedAsBefore(string? url) =>
        Assert.Equal("A valid absolute URL is required.", WebhookUrl.Refusal(url));
}
