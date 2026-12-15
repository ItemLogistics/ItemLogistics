using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Certes;

namespace InventoryStore.Infrastructure.Https;

// The account at the certificate authority, as it is kept on disk.
// PrivateKey is the DER encoded account key.
public sealed record AcmeAccount(int Id, string[] EmailAddresses, byte[] PrivateKey);

// A certificate with its private key, and the intermediate certificates to send along with it.
// Files written by LettuceEncrypt hold no intermediates; the TLS stack looks them up then.
public sealed record AcmeCertificate(X509Certificate2 Certificate, X509Certificate2Collection Issuers);

// The Let's Encrypt certificates and account in the data folder. The layout and formats are the ones
// LettuceEncrypt used, which got the certificates before. So a certificate or account from before
// stays in use, and an older version still finds what this one writes:
//   certs/<thumbprint>.pfx                                     certificate with key, PKCS #12, https.cert.password
//   accounts/<ACME host>/<directory path>/<account id>.json    account key, camelCase JSON
public sealed class AcmeFiles
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private readonly string _dataDir;
    private readonly string? _pfxPassword;

    public AcmeFiles(string dataDir, string? pfxPassword)
    {
        _dataDir = dataDir;
        _pfxPassword = pfxPassword;
    }

    public string CertDir => Path.Combine(_dataDir, "certs");

    public string AccountDir(Uri directory) =>
        Path.Combine(_dataDir, "accounts", directory.Authority, directory.LocalPath.TrimStart('/'));

    // Every certificate in certs/. A file that cannot be read (damaged, other password, no private
    // key) is skipped and passed to onError.
    public List<AcmeCertificate> LoadCertificates(Action<string, Exception>? onError = null)
    {
        var certificates = new List<AcmeCertificate>();
        if (!Directory.Exists(CertDir)) return certificates;

        foreach (var file in Directory.GetFiles(CertDir, "*.pfx"))
        {
            try
            {
                var content = X509CertificateLoader.LoadPkcs12CollectionFromFile(file, _pfxPassword);
                var certificate = content.FirstOrDefault(c => c.HasPrivateKey)
                    ?? throw new InvalidDataException("No certificate with a private key in the file.");
                var issuers = new X509Certificate2Collection();
                foreach (var other in content)
                    if (other != certificate) issuers.Add(other);
                certificates.Add(new AcmeCertificate(certificate, issuers));
            }
            catch (Exception ex)
            {
                onError?.Invoke(file, ex);
            }
        }
        return certificates;
    }

    // The certificate to serve for the domain: the one valid longest among those valid now.
    public static AcmeCertificate? PickCurrent(IEnumerable<AcmeCertificate> certificates, string domain, DateTimeOffset now) =>
        certificates
            .Where(c => c.Certificate.HasPrivateKey
                && new DateTimeOffset(c.Certificate.NotBefore) <= now && now < new DateTimeOffset(c.Certificate.NotAfter)
                && c.Certificate.MatchesHostname(domain))
            .OrderByDescending(c => c.Certificate.NotAfter)
            .FirstOrDefault();

    // A new certificate is due when there is none or the current one expires within renewBefore.
    public static bool NeedsRenewal(X509Certificate2? current, DateTimeOffset now, TimeSpan renewBefore) =>
        current is null || new DateTimeOffset(current.NotAfter) - now <= renewBefore;

    // The certificate the certificate authority issued (PEM) with its key (PEM), built by .NET, not
    // by the ACME library: its PFX uses an encryption older Windows versions cannot import. Loaded
    // through PKCS #12, because Windows' TLS stack cannot use a key that only lives in memory.
    public static AcmeCertificate FromPem(string certificatePem, IEnumerable<string> issuerPems, string keyPem)
    {
        using var created = X509Certificate2.CreateFromPem(certificatePem, keyPem);
        var certificate = X509CertificateLoader.LoadPkcs12(
            created.Export(X509ContentType.Pkcs12), null, X509KeyStorageFlags.Exportable);
        var issuers = new X509Certificate2Collection();
        foreach (var pem in issuerPems)
            issuers.Add(X509Certificate2.CreateFromPem(pem));
        return new AcmeCertificate(certificate, issuers);
    }

    // Writes certs/<thumbprint>.pfx with the intermediates and returns its path.
    public string SaveCertificate(AcmeCertificate certificate)
    {
        var file = Path.Combine(CertDir, certificate.Certificate.Thumbprint + ".pfx");
        var content = new X509Certificate2Collection(certificate.Certificate);
        content.AddRange(certificate.Issuers);
        WritePrivateFile(file, content.Export(X509ContentType.Pkcs12, _pfxPassword)!);
        return file;
    }

    // The newest account in the folder of this certificate authority that can be read, or null.
    // Files that cannot be read are passed to onError.
    public AcmeAccount? LoadAccount(Uri directory, Action<string, Exception>? onError = null)
    {
        var folder = AccountDir(directory);
        if (!Directory.Exists(folder)) return null;

        foreach (var file in Directory.GetFiles(folder, "*.json").OrderByDescending(File.GetLastWriteTimeUtc))
        {
            try
            {
                var account = JsonSerializer.Deserialize<AcmeAccount>(File.ReadAllBytes(file), Json);
                if (account?.PrivateKey is not { Length: > 0 })
                    throw new InvalidDataException("No account key in the file.");
                KeyFactory.FromDer(account.PrivateKey); // throws if the key is damaged
                return account with { EmailAddresses = account.EmailAddresses ?? [] };
            }
            catch (Exception ex)
            {
                onError?.Invoke(file, ex);
            }
        }
        return null;
    }

    // Writes accounts/<ACME host>/<directory path>/<id>.json and returns its path.
    public string SaveAccount(Uri directory, AcmeAccount account)
    {
        var file = Path.Combine(AccountDir(directory), account.Id + ".json");
        WritePrivateFile(file, JsonSerializer.SerializeToUtf8Bytes(account, Json));
        return file;
    }

    // Both files hold a private key: only the owner may read them on Linux. Written to a temporary
    // file first, so a reader never sees half a file.
    private static void WritePrivateFile(string file, byte[] content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        var temporary = file + ".tmp";
        var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        using (var stream = new FileStream(temporary, options))
            stream.Write(content);
        File.Move(temporary, file, overwrite: true);
    }
}
