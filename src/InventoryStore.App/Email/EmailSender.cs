using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using InventoryStore.App.Node;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;

namespace InventoryStore.App.Email;

// Mail goes out through Node (#65 step 6: /internal/mail/send and /internal/mail/ready, server/src/notify/routes.ts),
// which reads the settings below and sends through Mailjet's Send API v3.1 with the operator's own keys. Nothing of a
// mail is stored. The texts the visitor sees are made here, from the reason Node gives.
internal sealed class EmailSender(NodeServer node) : IEmailSender
{
    public const string ApiKeySettingKey = "module.email.mailjetApiKey";
    public const string SecretKeySettingKey = "module.email.mailjetSecretKey";
    public const string FromAddressSettingKey = "module.email.fromAddress";
    public const string FromNameSettingKey = "module.email.fromName";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // False also while Node does not answer within 3 s: no reset is started that could not be mailed.
    public async Task<bool> IsConfiguredAsync() =>
        (await CallAsync<MailReady>("ready", new { }, TimeSpan.FromSeconds(3), default))?.Ready == true;

    public async Task<EmailResult> SendAsync(
        string toEmail, string subject, string htmlBody, string? textBody = null, CancellationToken ct = default)
    {
        var text = string.IsNullOrWhiteSpace(textBody) ? StripHtml(htmlBody) : textBody;
        var reply = await CallAsync<MailReply>("send", new { to = toEmail, subject, html = htmlBody, text }, TimeSpan.FromSeconds(20), ct);
        var general = T("Check the API key, secret key, and that the sender address is a verified Mailjet sender.");
        return reply?.Reason switch
        {
            "sent" => EmailResult.Ok,
            "not-configured" => EmailResult.Fail(T("Email is not configured. Set the Mailjet API key, secret key, and sender address.")),
            "rejected" or "auth" => EmailResult.Fail(T("Mailjet rejected the request (HTTP {0}).", reply.Status) + " " + (reply.Status == 401
                ? T("Check the API key and secret key.") : reply.Message is null ? general : reply.Field is null ? reply.Message : T("{0} (field: {1})", reply.Message, reply.Field))),
            "refused" => EmailResult.Fail(T("Enter a valid email address.")),   // a list or a line break: not sent
            _ => EmailResult.Fail(T("Could not reach Mailjet: {0}", reply?.Message ?? "Node server unavailable")),
        };
    }

    // Null: Node did not answer in time or not at all, also when the connection broke while the answer was read.
    private async Task<T?> CallAsync<T>(string route, object body, TimeSpan limit, CancellationToken ct) where T : class
    {
        if (node.Target is not { } target) return null;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(limit);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{target.Prefix}internal/mail/{route}") { Content = JsonContent.Create(body, options: Json) };
        request.Headers.Add(NodeHostRules.KeyHeader, target.Key);
        try
        {
            using var response = await NodeServer.Client.SendAsync(request, timeout.Token);
            return response.StatusCode == HttpStatusCode.OK ? await response.Content.ReadFromJsonAsync<T>(Json, timeout.Token) : null;
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or JsonException or IOException) { return null; }
    }

    private sealed record MailReady(bool Ready);
    private sealed record MailReply(string Reason, int Status, string? Message, string? Field);

    // Crude HTML-to-text fallback for the plain-text alternative part.
    private static string StripHtml(string html)
    {
        var text = System.Text.RegularExpressions.Regex.Replace(html, "<[^>]+>", " ");
        text = System.Net.WebUtility.HtmlDecode(text);
        return System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ").Trim();
    }
}
