namespace InventoryStore.Application.Services;

// A webhook is delivered with an HTTP POST, so only absolute http and https addresses can be saved.
// On Linux a bare path such as /hooks/inventory parses as an absolute file URL, hence the scheme check.
public static class WebhookUrl
{
    // The translated reason why the address cannot be saved, or null when it can.
    public static string? Refusal(string? url)
    {
        if (string.IsNullOrWhiteSpace(url) || !Uri.TryCreate(url.Trim(), UriKind.Absolute, out var parsed))
            return T("A valid absolute URL is required.");
        if (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps)
            return T("The URL must start with http:// or https://.");
        return null;
    }
}
