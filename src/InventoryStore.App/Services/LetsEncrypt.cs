using Microsoft.AspNetCore.Server.Kestrel.Core.Features;
using InventoryStore.Infrastructure.Https;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.AspNetCore.Server.Kestrel.Https;

namespace InventoryStore.App.Services;

// What the HTTPS settings say about Let's Encrypt (https.domain, https.letsencrypt.email, https.cert.password).
internal sealed record LetsEncryptSettings(string Domain, string? Email, string? CertPassword, string DataDir)
{
    public AcmeFiles Files { get; } = new(DataDir, CertPassword);
}

// Answers GET /.well-known/acme-challenge/{token} before anything else in the pipeline, also on
// port 80 (see the redirect in Program.ConfigureApp). Tokens of no running order get a 404.
internal sealed class AcmeChallengeStartupFilter(AcmeChallenges challenges) : IStartupFilter
{
    public const string PathPrefix = "/.well-known/acme-challenge";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Map(PathPrefix, branch => branch.Run(async context =>
        {
            var token = context.Request.Path.Value?.TrimStart('/') ?? "";
            if (!HttpMethods.IsGet(context.Request.Method) || !challenges.TryGetHttp(token, out var answer))
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            context.Response.ContentType = "application/octet-stream";
            await context.Response.WriteAsync(answer, context.RequestAborted);
        }));
        next(app);
    };
}

internal static class LetsEncryptExtensions
{
    // Set on a connection whose ClientHello asks for "acme-tls/1" while a TLS-ALPN-01 challenge is open.
    private const string OffersAcmeTls = "LetsEncrypt.OffersAcmeTls";

    public static IServiceCollection AddLetsEncrypt(this IServiceCollection services, LetsEncryptSettings settings)
    {
        services.AddSingleton(settings);
        services.AddSingleton<AcmeChallenges>();
        services.AddSingleton(provider => new AcmeCertificateSelector(settings.Domain,
            provider.GetRequiredService<AcmeChallenges>(),
            LoadStored(settings, provider.GetRequiredService<ILogger<AcmeCertificateSelector>>()),
            provider.GetRequiredService<ILogger<AcmeCertificateSelector>>()));
        services.AddSingleton<IStartupFilter, AcmeChallengeStartupFilter>();
        services.AddHostedService<LetsEncryptService>();
        return services;
    }

    // HTTPS on this endpoint with the current Let's Encrypt certificate, looked up per connection.
    // While a TLS-ALPN-01 challenge is open, the ClientHello is read first to see who asks for it.
    public static ListenOptions UseLetsEncrypt(this ListenOptions listen, IServiceProvider services)
    {
        var selector = services.GetRequiredService<AcmeCertificateSelector>();
        var challenges = services.GetRequiredService<AcmeChallenges>();
        listen.UseTlsClientHelloListener((connection, hello) =>
        {
            if (challenges.HasTlsAlpn && TlsClientHello.OffersProtocol(hello, AcmeCertificateSelector.AcmeTls.Protocol.Span))
                connection.Items[OffersAcmeTls] = true;
        }, TimeSpan.FromSeconds(10)); // as long as Kestrel's own handshake timeout
        listen.UseHttps(new TlsHandshakeCallbackOptions
        {
            OnConnection = context => ValueTask.FromResult(selector.Options(
                context.ClientHelloInfo.ServerName, context.Connection.Items.ContainsKey(OffersAcmeTls))),
        });
        // The CA only needs the handshake for TLS-ALPN-01 (RFC 8737); such a connection serves nothing else.
        listen.Use(next => async connection =>
        {
            var protocol = connection.Features.Get<ITlsApplicationProtocolFeature>()?.ApplicationProtocol ?? default;
            if (protocol.Span.SequenceEqual(AcmeCertificateSelector.AcmeTls.Protocol.Span))
            {
                connection.Abort();
                return;
            }
            await next(connection);
        });
        return listen;
    }

    // The newest valid stored certificate for the domain, or null.
    private static AcmeCertificate? LoadStored(LetsEncryptSettings settings, ILogger logger)
    {
        AcmeCertificate? current = null;
        try
        {
            var stored = settings.Files.LoadCertificates((file, ex) =>
                logger.LogWarning("Let's Encrypt: could not read the certificate {File}: {Error}", file, ex.Message));
            current = AcmeFiles.PickCurrent(stored, settings.Domain, DateTimeOffset.Now);
        }
        catch (Exception ex)
        {
            // An unreadable folder must not keep the app from starting; a new certificate is ordered then.
            logger.LogWarning(ex, "Let's Encrypt: could not read the stored certificates");
        }

        if (current is null)
            logger.LogInformation("Let's Encrypt: no stored certificate for {Domain} yet", settings.Domain);
        else
            logger.LogInformation("Let's Encrypt: using the stored certificate {Thumbprint} for {Domain}, valid until {NotAfter:u}",
                current.Certificate.Thumbprint, settings.Domain, current.Certificate.NotAfter.ToUniversalTime());
        return current;
    }
}
