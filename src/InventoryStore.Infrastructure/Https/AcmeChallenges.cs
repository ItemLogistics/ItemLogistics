using System.Collections.Concurrent;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
using Certes;

namespace InventoryStore.Infrastructure.Https;

// The challenges of the order in progress, empty otherwise:
//   HTTP-01      the answer for GET /.well-known/acme-challenge/{token} on port 80, by token
//   TLS-ALPN-01  the certificate to show a client that asks for "acme-tls/1" on port 443, by domain
public sealed class AcmeChallenges
{
    private readonly ConcurrentDictionary<string, string> _http = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SslStreamCertificateContext> _tlsAlpn = new(StringComparer.OrdinalIgnoreCase);

    public void AddHttp(string token, string keyAuthorization) => _http[token] = keyAuthorization;
    public void RemoveHttp(string token) => _http.TryRemove(token, out _);
    public bool TryGetHttp(string token, out string keyAuthorization) => _http.TryGetValue(token, out keyAuthorization!);

    public void AddTlsAlpn(string domain, X509Certificate2 certificate) =>
        _tlsAlpn[domain] = SslStreamCertificateContext.Create(certificate, null, offline: true);
    public void RemoveTlsAlpn(string domain) => _tlsAlpn.TryRemove(domain, out _);

    // Whether any TLS-ALPN-01 challenge is open; only then is the ClientHello looked at.
    public bool HasTlsAlpn => !_tlsAlpn.IsEmpty;

    public SslStreamCertificateContext? TlsAlpnFor(string? serverName) =>
        serverName is not null && _tlsAlpn.TryGetValue(serverName, out var context) ? context : null;

    // The certificate for a TLS-ALPN-01 challenge (RFC 8737): self-signed for the domain, with the
    // critical acmeIdentifier extension that carries the hash of the key authorization. Certes makes it.
    public static X509Certificate2 TlsAlpnCertificate(IKey accountKey, string token, string domain)
    {
        var key = KeyFactory.NewKey(KeyAlgorithm.ES256);
        using var created = X509Certificate2.CreateFromPem(accountKey.TlsAlpnCertificate(token, domain, key), key.ToPem());
        // Windows' TLS stack cannot use a key that only lives in memory; one loaded from a PFX works everywhere.
        return X509CertificateLoader.LoadPkcs12(created.Export(X509ContentType.Pfx), null);
    }
}
