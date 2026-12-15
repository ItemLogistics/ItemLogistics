using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Certes;
using Certes.Acme;
using InventoryStore.Infrastructure.Https;

namespace InventoryStore.Tests;

// The certificate and account files are the ones LettuceEncrypt wrote; these tests build them the
// way it did (FileSystemCertificateRepository, FileSystemAccountStore in LettuceEncrypt 1.3.2).
public sealed class AcmeFilesTests : IDisposable
{
    private const string Domain = "inventar.example.org";
    private readonly string _folder = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
    private static readonly DateTimeOffset Now = DateTimeOffset.Now;

    public void Dispose()
    {
        if (Directory.Exists(_folder)) Directory.Delete(_folder, recursive: true);
    }

    private static X509Certificate2 Certificate(string domain, DateTimeOffset notBefore, DateTimeOffset notAfter)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=" + domain, key, HashAlgorithmName.SHA256);
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName(domain);
        request.CertificateExtensions.Add(names.Build());
        return request.CreateSelfSigned(notBefore, notAfter);
    }

    // As LettuceEncrypt saved it: certs/<thumbprint>.pfx, exported with the configured password.
    private string WriteLikeLettuceEncrypt(X509Certificate2 certificate, string? password)
    {
        var certs = Directory.CreateDirectory(Path.Combine(_folder, "certs")).FullName;
        var file = Path.Combine(certs, certificate.Thumbprint + ".pfx");
        File.WriteAllBytes(file, certificate.Export(X509ContentType.Pfx, password));
        return file;
    }

    [Theory]
    [InlineData("geheim")]
    [InlineData("")]
    [InlineData(null)]
    public void AStoredCertificate_IsRead_WithAndWithoutPassword(string? password)
    {
        var original = Certificate(Domain, Now.AddDays(-1), Now.AddDays(60));
        WriteLikeLettuceEncrypt(original, password);

        var loaded = Assert.Single(new AcmeFiles(_folder, password).LoadCertificates());

        Assert.Equal(original.Thumbprint, loaded.Certificate.Thumbprint);
        Assert.True(loaded.Certificate.HasPrivateKey);
        Assert.Empty(loaded.Issuers);
    }

    [Fact]
    public void AFileWithAnotherPasswordOrDamaged_IsSkippedAndReported()
    {
        var good = Certificate(Domain, Now.AddDays(-1), Now.AddDays(60));
        WriteLikeLettuceEncrypt(good, "richtig");
        var other = WriteLikeLettuceEncrypt(Certificate(Domain, Now.AddDays(-1), Now.AddDays(70)), "falsch");
        var damaged = Path.Combine(_folder, "certs", "DAMAGED.pfx");
        File.WriteAllBytes(damaged, [1, 2, 3]);

        var failed = new List<string>();
        var loaded = new AcmeFiles(_folder, "richtig").LoadCertificates((file, _) => failed.Add(file));

        Assert.Equal(good.Thumbprint, Assert.Single(loaded).Certificate.Thumbprint);
        Assert.Equal(new[] { damaged, other }.Order(), failed.Order());
    }

    [Fact]
    public void NoFolder_NoCertificates()
    {
        Assert.Empty(new AcmeFiles(_folder, null).LoadCertificates());
    }

    [Fact]
    public void TheCurrentCertificate_IsTheValidOneForTheDomain_ThatLastsLongest()
    {
        var older = Certificate(Domain, Now.AddDays(-60), Now.AddDays(30));
        var newer = Certificate(Domain, Now.AddDays(-1), Now.AddDays(89));
        var expired = Certificate(Domain, Now.AddDays(-100), Now.AddDays(-10));
        var notYetValid = Certificate(Domain, Now.AddDays(1), Now.AddDays(200));
        var otherDomain = Certificate("other.example.org", Now.AddDays(-1), Now.AddDays(300));
        foreach (var certificate in new[] { older, newer, expired, notYetValid, otherDomain })
            WriteLikeLettuceEncrypt(certificate, "pw");

        var stored = new AcmeFiles(_folder, "pw").LoadCertificates();

        Assert.Equal(5, stored.Count);
        Assert.Equal(newer.Thumbprint, AcmeFiles.PickCurrent(stored, Domain, Now)?.Certificate.Thumbprint);
        Assert.Equal(newer.Thumbprint, AcmeFiles.PickCurrent(stored, "INVENTAR.example.org", Now)?.Certificate.Thumbprint);
        Assert.Null(AcmeFiles.PickCurrent(stored, "third.example.org", Now));
        Assert.Null(AcmeFiles.PickCurrent(stored.Where(c => c.Certificate.Thumbprint != newer.Thumbprint
            && c.Certificate.Thumbprint != older.Thumbprint), Domain, Now));
    }

    [Fact]
    public void ACertificateWithoutPrivateKey_IsNotPicked()
    {
        var withKey = Certificate(Domain, Now.AddDays(-1), Now.AddDays(10));
        var publicOnly = X509CertificateLoader.LoadCertificate(Certificate(Domain, Now.AddDays(-1), Now.AddDays(90)).RawData);

        Assert.Equal(withKey.Thumbprint, AcmeFiles.PickCurrent(
            [new AcmeCertificate(withKey, []), new AcmeCertificate(publicOnly, [])], Domain, Now)?.Certificate.Thumbprint);
    }

    [Theory]
    [InlineData(31, false)]
    [InlineData(30.01, false)]
    [InlineData(29.99, true)]
    [InlineData(1, true)]
    [InlineData(-1, true)]
    public void ARenewal_IsDue_ThirtyDaysBeforeExpiry(double daysLeft, bool due)
    {
        var certificate = Certificate(Domain, Now.AddDays(-60), Now.AddDays(daysLeft));

        Assert.Equal(due, AcmeFiles.NeedsRenewal(certificate, Now, TimeSpan.FromDays(30)));
    }

    [Fact]
    public void ARenewal_IsDue_WithoutCertificate_AndAHugeWindowDoesNotOverflow()
    {
        Assert.True(AcmeFiles.NeedsRenewal(null, Now, TimeSpan.FromDays(30)));
        var certificate = Certificate(Domain, Now.AddDays(-1), Now.AddDays(90));
        Assert.True(AcmeFiles.NeedsRenewal(certificate, Now, TimeSpan.MaxValue));
    }

    // A leaf certificate signed by an intermediate, as a certificate authority hands it out.
    private static AcmeCertificate IssuedCertificate()
    {
        using var caKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var caRequest = new CertificateRequest("CN=Test Intermediate", caKey, HashAlgorithmName.SHA256);
        caRequest.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        using var intermediate = caRequest.CreateSelfSigned(Now.AddDays(-10), Now.AddDays(400));

        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=" + Domain, key, HashAlgorithmName.SHA256);
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName(Domain);
        request.CertificateExtensions.Add(names.Build());
        using var leaf = request.Create(intermediate, Now.AddDays(-1), Now.AddDays(90), [1, 2, 3, 4]);
        return new AcmeCertificate(leaf.CopyWithPrivateKey(key),
            [X509CertificateLoader.LoadCertificate(intermediate.RawData)]);
    }

    [Fact]
    public void ASavedCertificate_LandsWhereLettuceEncryptLooks_AndOpensWithThePassword()
    {
        var issued = IssuedCertificate();
        var certificate = issued.Certificate;

        var file = new AcmeFiles(_folder, "pw").SaveCertificate(issued);

        Assert.Equal(Path.Combine(_folder, "certs", certificate.Thumbprint + ".pfx"), file);
        Assert.Equal([file], Directory.GetFiles(Path.Combine(_folder, "certs")));
        // What LettuceEncrypt did with each file in certs/: it still gets the certificate with the key.
        var reread = X509CertificateLoader.LoadPkcs12FromFile(file, "pw");
        Assert.Equal(certificate.Thumbprint, reread.Thumbprint);
        Assert.True(reread.HasPrivateKey);
        // And this version gets the intermediate back.
        var loaded = Assert.Single(new AcmeFiles(_folder, "pw").LoadCertificates());
        Assert.Equal(certificate.Thumbprint, loaded.Certificate.Thumbprint);
        Assert.Equal(issued.Issuers[0].Thumbprint, Assert.Single(loaded.Issuers).Thumbprint);
        Assert.False(Assert.Single(loaded.Issuers).HasPrivateKey);
        if (!OperatingSystem.IsWindows())
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(file));
    }

    // What the certificate authority hands out (PEM) with the key Certes made (its own PEM format),
    // built by .NET and saved as LettuceEncrypt did.
    [Fact]
    public void AnIssuedCertificate_IsBuiltFromPem_AndSavedWithThePassword()
    {
        using var caKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var caRequest = new CertificateRequest("CN=Test Intermediate", caKey, HashAlgorithmName.SHA256);
        caRequest.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        using var intermediate = caRequest.CreateSelfSigned(Now.AddDays(-10), Now.AddDays(400));
        var certesKey = KeyFactory.NewKey(KeyAlgorithm.ES256);
        using var key = ECDsa.Create();
        key.ImportFromPem(certesKey.ToPem());
        var request = new CertificateRequest("CN=" + Domain, key, HashAlgorithmName.SHA256);
        using var leaf = request.Create(intermediate, Now.AddDays(-1), Now.AddDays(90), [5, 6, 7, 8]);

        var built = AcmeFiles.FromPem(leaf.ExportCertificatePem(), [intermediate.ExportCertificatePem()], certesKey.ToPem());

        Assert.Equal(leaf.Thumbprint, built.Certificate.Thumbprint);
        Assert.True(built.Certificate.HasPrivateKey);
        Assert.Equal(intermediate.Thumbprint, Assert.Single(built.Issuers).Thumbprint);
        var file = new AcmeFiles(_folder, "geheim").SaveCertificate(built);
        var reread = X509CertificateLoader.LoadPkcs12CollectionFromFile(file, "geheim");
        Assert.Equal(2, reread.Count);
        Assert.True(reread.Single(c => c.Thumbprint == leaf.Thumbprint).HasPrivateKey);
    }

    // A LettuceEncrypt AccountModel as JSON: camelCase, the key DER encoded in base64.
    private string WriteLettuceEncryptAccount(Uri directory, int id, byte[] privateKey, string email = "admin@example.org")
    {
        var folder = Path.Combine(_folder, "accounts", directory.Authority, directory.LocalPath.Substring(1));
        Directory.CreateDirectory(folder);
        var file = Path.Combine(folder, $"{id}.json");
        File.WriteAllText(file,
            $$"""{"id":{{id}},"emailAddresses":["{{email}}"],"privateKey":"{{Convert.ToBase64String(privateKey)}}"}""");
        return file;
    }

    [Fact]
    public void ALettuceEncryptAccount_IsRead()
    {
        var key = KeyFactory.NewKey(KeyAlgorithm.ES256).ToDer();
        var file = WriteLettuceEncryptAccount(WellKnownServers.LetsEncryptV2, 987654321, key);
        Assert.Equal(
            Path.Combine(_folder, "accounts", "acme-v02.api.letsencrypt.org", "directory", "987654321.json"), file);

        var account = new AcmeFiles(_folder, null).LoadAccount(WellKnownServers.LetsEncryptV2);

        Assert.NotNull(account);
        Assert.Equal(987654321, account.Id);
        Assert.Equal(["admin@example.org"], account.EmailAddresses);
        Assert.Equal(key, account.PrivateKey);
        Assert.Equal(KeyFactory.FromDer(key).Thumbprint(), KeyFactory.FromDer(account.PrivateKey).Thumbprint());
    }

    [Fact]
    public void AnAccountOfAnotherCertificateAuthority_IsNotUsed()
    {
        WriteLettuceEncryptAccount(WellKnownServers.LetsEncryptStagingV2, 1, KeyFactory.NewKey(KeyAlgorithm.ES256).ToDer());

        Assert.Null(new AcmeFiles(_folder, null).LoadAccount(WellKnownServers.LetsEncryptV2));
    }

    [Fact]
    public void AnUnreadableAccount_IsSkippedAndReported()
    {
        var damagedKey = WriteLettuceEncryptAccount(WellKnownServers.LetsEncryptV2, 1, [1, 2, 3]);
        var folder = Path.GetDirectoryName(damagedKey)!;
        var notJson = Path.Combine(folder, "2.json");
        File.WriteAllText(notJson, "{ half");
        var noKey = Path.Combine(folder, "3.json");
        File.WriteAllText(noKey, """{"id":3,"emailAddresses":[]}""");

        var failed = new List<string>();
        Assert.Null(new AcmeFiles(_folder, null).LoadAccount(WellKnownServers.LetsEncryptV2, (file, _) => failed.Add(file)));
        Assert.Equal(new[] { damagedKey, notJson, noKey }.Order(), failed.Order());

        var good = WriteLettuceEncryptAccount(WellKnownServers.LetsEncryptV2, 4, KeyFactory.NewKey(KeyAlgorithm.ES256).ToDer());
        Assert.Equal(4, new AcmeFiles(_folder, null).LoadAccount(WellKnownServers.LetsEncryptV2)?.Id);
    }

    [Fact]
    public void ASavedAccount_IsWrittenAsLettuceEncryptDid_AndTheNewestWins()
    {
        var pebble = new Uri("https://pebble.test/dir");
        var files = new AcmeFiles(_folder, null);
        var first = new AcmeAccount(0, [], KeyFactory.NewKey(KeyAlgorithm.ES256).ToDer());
        var second = new AcmeAccount(42, ["admin@example.org"], KeyFactory.NewKey(KeyAlgorithm.ES256).ToDer());

        files.SaveAccount(pebble, first);
        File.SetLastWriteTimeUtc(files.SaveAccount(pebble, first), DateTime.UtcNow.AddMinutes(-5));
        var file = files.SaveAccount(pebble, second);

        Assert.Equal(Path.Combine(_folder, "accounts", "pebble.test", "dir", "42.json"), file);
        Assert.Equal(
            $$"""{"id":42,"emailAddresses":["admin@example.org"],"privateKey":"{{Convert.ToBase64String(second.PrivateKey)}}"}""",
            File.ReadAllText(file));
        var loaded = files.LoadAccount(pebble);
        Assert.Equal(42, loaded?.Id);
        Assert.Equal(second.PrivateKey, loaded?.PrivateKey);
        if (!OperatingSystem.IsWindows())
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(file));
    }
}
