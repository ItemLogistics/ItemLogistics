using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace InventoryStore.Infrastructure.Https;

// Picks the certificate for each TLS handshake on the HTTPS port:
// - a client that asks for "acme-tls/1" for the domain while a TLS-ALPN-01 challenge is open gets the
//   challenge certificate, and "acme-tls/1" as the only protocol;
// - everyone else gets the Let's Encrypt certificate, which a renewal replaces without a restart;
// - as long as there is none, a short-lived self-signed one, so HTTPS answers at all.
public sealed class AcmeCertificateSelector
{
    public static readonly SslApplicationProtocol AcmeTls = new("acme-tls/1");

    private sealed record Served(X509Certificate2 Certificate, SslStreamCertificateContext Context);

    private readonly string _domain;
    private readonly AcmeChallenges _challenges;
    private readonly ILogger _logger;
    private readonly Lock _selfSignedLock = new();
    private volatile AcmeCertificate? _current;
    private volatile Served? _served;
    private Served? _selfSigned;

    public AcmeCertificateSelector(string domain, AcmeChallenges challenges, AcmeCertificate? current, ILogger? logger = null)
    {
        _domain = domain;
        _challenges = challenges;
        _current = current;
        _logger = logger ?? NullLogger.Instance;
    }

    // The Let's Encrypt certificate, null while there is none.
    public X509Certificate2? Current => _current?.Certificate;

    public void Use(AcmeCertificate certificate) => _current = certificate;

    // For Kestrel, per handshake. ApplicationProtocols stays null for normal clients, so Kestrel
    // offers HTTP/2 and HTTP/1.1 as usual.
    public SslServerAuthenticationOptions Options(string? serverName, bool offersAcmeTls)
    {
        if (offersAcmeTls && string.Equals(serverName, _domain, StringComparison.OrdinalIgnoreCase)
            && _challenges.TlsAlpnFor(serverName) is { } challenge)
            return new SslServerAuthenticationOptions { ServerCertificateContext = challenge, ApplicationProtocols = [AcmeTls] };

        return new SslServerAuthenticationOptions { ServerCertificateContext = Select() };
    }

    // The context carries the intermediates; for a certificate stored without them the TLS stack
    // looks them up once (offline: false).
    public SslStreamCertificateContext Select()
    {
        var current = _current;
        if (current is null) return SelfSigned();

        var served = _served;
        if (served?.Certificate != current.Certificate)
            _served = served = new Served(current.Certificate,
                SslStreamCertificateContext.Create(current.Certificate, current.Issuers, offline: false));
        return served.Context;
    }

    private SslStreamCertificateContext SelfSigned()
    {
        lock (_selfSignedLock)
        {
            if (_selfSigned is null || _selfSigned.Certificate.NotAfter.ToUniversalTime() < DateTime.UtcNow.AddHours(1))
            {
                var certificate = CreateSelfSigned(_domain);
                _selfSigned = new Served(certificate, SslStreamCertificateContext.Create(certificate, null, offline: true));
                _logger.LogInformation("Let's Encrypt: serving a temporary self-signed certificate for {Domain} until a real one arrives", _domain);
            }
            return _selfSigned.Context;
        }
    }

    public static X509Certificate2 CreateSelfSigned(string domain)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=" + domain, key, HashAlgorithmName.SHA256);
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName(domain);
        request.CertificateExtensions.Add(names.Build());
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
            [new Oid("1.3.6.1.5.5.7.3.1")], critical: false)); // server authentication

        var now = DateTimeOffset.UtcNow;
        using var created = request.CreateSelfSigned(now.AddHours(-1), now.AddDays(1));
        // Windows' TLS stack cannot use the key of a certificate created in memory; one loaded
        // from a PFX works everywhere.
        return X509CertificateLoader.LoadPkcs12(created.Export(X509ContentType.Pfx), null);
    }
}
