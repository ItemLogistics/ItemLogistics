using System.Formats.Asn1;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Certes;
using InventoryStore.Infrastructure.Https;

namespace InventoryStore.Tests;

// What Kestrel serves on the HTTPS port (AcmeCertificateSelector) and the open challenges (AcmeChallenges).
public sealed class AcmeSelectionTests
{
    private const string Domain = "inventar.example.org";
    private const string AcmeIdentifierOid = "1.3.6.1.5.5.7.1.31";
    private static readonly SslApplicationProtocol AcmeTls = AcmeCertificateSelector.AcmeTls;

    private static AcmeCertificate Issued(string domain = Domain)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=" + domain, key, HashAlgorithmName.SHA256);
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName(domain);
        request.CertificateExtensions.Add(names.Build());
        using var created = request.CreateSelfSigned(DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddDays(60));
        return new AcmeCertificate(X509CertificateLoader.LoadPkcs12(created.Export(X509ContentType.Pfx), null), []);
    }

    private static (AcmeChallenges Challenges, X509Certificate2 Challenge) OpenTlsAlpnChallenge()
    {
        var challenges = new AcmeChallenges();
        var certificate = AcmeChallenges.TlsAlpnCertificate(KeyFactory.NewKey(KeyAlgorithm.ES256), "token-1", Domain);
        challenges.AddTlsAlpn(Domain, certificate);
        return (challenges, certificate);
    }

    [Fact]
    public void HttpChallenge_OnlyTokensOfTheRunningOrderAreAnswered()
    {
        var challenges = new AcmeChallenges();
        challenges.AddHttp("abc", "abc.key");

        Assert.True(challenges.TryGetHttp("abc", out var answer));
        Assert.Equal("abc.key", answer);
        Assert.False(challenges.TryGetHttp("ABC", out _));
        Assert.False(challenges.TryGetHttp("other", out _));

        challenges.RemoveHttp("abc");
        Assert.False(challenges.TryGetHttp("abc", out _));
    }

    [Fact]
    public void TlsAlpnCertificate_FollowsRfc8737()
    {
        var accountKey = KeyFactory.NewKey(KeyAlgorithm.ES256);
        var certificate = AcmeChallenges.TlsAlpnCertificate(accountKey, "token-1", Domain);

        Assert.True(certificate.HasPrivateKey);
        Assert.True(certificate.MatchesHostname(Domain));
        var extension = Assert.Single(certificate.Extensions.Cast<X509Extension>(), e => e.Oid?.Value == AcmeIdentifierOid);
        Assert.True(extension.Critical);
        // The extension value is an OCTET STRING with the SHA-256 of the key authorization.
        var expected = SHA256.HashData(Encoding.UTF8.GetBytes(accountKey.KeyAuthorization("token-1")));
        Assert.Equal(expected, new AsnReader(extension.RawData, AsnEncodingRules.DER).ReadOctetString());
    }

    [Fact]
    public void ANormalClient_GetsTheCurrentCertificate_AndKestrelsProtocols()
    {
        var current = Issued();
        var (challenges, _) = OpenTlsAlpnChallenge();
        var selector = new AcmeCertificateSelector(Domain, challenges, current);

        var options = selector.Options(Domain, offersAcmeTls: false);

        Assert.Equal(current.Certificate.Thumbprint, options.ServerCertificateContext!.TargetCertificate.Thumbprint);
        Assert.Null(options.ApplicationProtocols); // Kestrel fills in HTTP/2 and HTTP/1.1
    }

    [Fact]
    public void AnAcmeTlsClientForTheDomain_GetsTheChallengeCertificate_WhileTheChallengeIsOpen()
    {
        var current = Issued();
        var (challenges, challenge) = OpenTlsAlpnChallenge();
        var selector = new AcmeCertificateSelector(Domain, challenges, current);

        var options = selector.Options(Domain.ToUpperInvariant(), offersAcmeTls: true);
        Assert.Equal(challenge.Thumbprint, options.ServerCertificateContext!.TargetCertificate.Thumbprint);
        Assert.Equal([AcmeTls], options.ApplicationProtocols!);

        challenges.RemoveTlsAlpn(Domain);
        options = selector.Options(Domain, offersAcmeTls: true);
        Assert.Equal(current.Certificate.Thumbprint, options.ServerCertificateContext!.TargetCertificate.Thumbprint);
        Assert.Null(options.ApplicationProtocols);
    }

    [Theory]
    [InlineData("other.example.org")]
    [InlineData(null)]
    public void AnAcmeTlsClientForAnotherName_GetsTheNormalCertificate(string? serverName)
    {
        var current = Issued();
        var (challenges, _) = OpenTlsAlpnChallenge();
        var selector = new AcmeCertificateSelector(Domain, challenges, current);

        var options = selector.Options(serverName, offersAcmeTls: true);

        Assert.Equal(current.Certificate.Thumbprint, options.ServerCertificateContext!.TargetCertificate.Thumbprint);
        Assert.Null(options.ApplicationProtocols);
    }

    [Fact]
    public void WithoutACertificate_ASelfSignedOneIsServed_UntilARealOneIsUsed()
    {
        var selector = new AcmeCertificateSelector(Domain, new AcmeChallenges(), current: null);

        var first = selector.Select().TargetCertificate;
        Assert.Null(selector.Current);
        Assert.Equal("CN=" + Domain, first.Subject);
        Assert.Equal(first.Subject, first.Issuer);
        Assert.True(first.MatchesHostname(Domain));
        Assert.True(first.NotAfter.ToUniversalTime() > DateTime.UtcNow.AddHours(20));
        Assert.Same(first, selector.Select().TargetCertificate); // made once, not per handshake

        var issued = Issued();
        selector.Use(issued);
        Assert.Same(issued.Certificate, selector.Current);
        Assert.Equal(issued.Certificate.Thumbprint, selector.Select().TargetCertificate.Thumbprint);
    }

    // A real TLS handshake: the server reads the ClientHello first, as Kestrel's listener does.
    [Fact]
    public async Task Handshake_OnlyAnAcmeTlsClient_SeesTheChallengeCertificate()
    {
        var current = Issued();
        var (challenges, challenge) = OpenTlsAlpnChallenge();
        var selector = new AcmeCertificateSelector(Domain, challenges, current);

        var (acmeCertificate, acmeProtocol) = await HandshakeAsync(selector, Domain, AcmeTls);
        Assert.Equal(challenge.Thumbprint, acmeCertificate.Thumbprint);
        Assert.Equal(AcmeTls, acmeProtocol);

        var (browserCertificate, browserProtocol) = await HandshakeAsync(selector, Domain,
            SslApplicationProtocol.Http2, SslApplicationProtocol.Http11);
        Assert.Equal(current.Certificate.Thumbprint, browserCertificate.Thumbprint);
        Assert.NotEqual(AcmeTls, browserProtocol);
    }

    private static async Task<(X509Certificate2, SslApplicationProtocol)> HandshakeAsync(
        AcmeCertificateSelector selector, string serverName, params SslApplicationProtocol[] protocols)
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var server = Task.Run(async () =>
        {
            using var socket = await listener.AcceptTcpClientAsync(timeout.Token);
            var network = socket.GetStream();
            var hello = await ReadRecordAsync(network, timeout.Token);
            var offers = TlsClientHello.OffersProtocol(hello, AcmeTls.Protocol.Span);
            await using var tls = new SslStream(new ReplayStream(hello, network));
            await tls.AuthenticateAsServerAsync((_, info, _, _) => ValueTask.FromResult(selector.Options(info.ServerName, offers)),
                null, timeout.Token);
            while (await tls.ReadAsync(new byte[1], timeout.Token) > 0) { } // until the client closes
        });

        using var client = new TcpClient();
        await client.ConnectAsync(IPAddress.Loopback, ((IPEndPoint)listener.LocalEndpoint).Port, timeout.Token);
        await using var tls = new SslStream(client.GetStream());
        await tls.AuthenticateAsClientAsync(new SslClientAuthenticationOptions
        {
            TargetHost = serverName,
            ApplicationProtocols = [.. protocols],
            RemoteCertificateValidationCallback = (_, _, _, _) => true,
        }, timeout.Token);
        var result = (X509CertificateLoader.LoadCertificate(tls.RemoteCertificate!.GetRawCertData()), tls.NegotiatedApplicationProtocol);
        client.Close();
        try { await server; } catch (IOException) { } catch (OperationCanceledException) { }
        return result;
    }

    private static async Task<byte[]> ReadRecordAsync(Stream stream, CancellationToken cancel)
    {
        var header = new byte[5];
        await stream.ReadExactlyAsync(header, cancel);
        var record = new byte[5 + (header[3] << 8 | header[4])];
        header.CopyTo(record, 0);
        await stream.ReadExactlyAsync(record.AsMemory(5), cancel);
        return record;
    }

    // Gives back the bytes already read, then the rest of the stream.
    private sealed class ReplayStream(byte[] prefix, Stream inner) : Stream
    {
        private int _position;

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override int Read(Span<byte> buffer)
        {
            if (_position >= prefix.Length) return inner.Read(buffer);
            var length = Math.Min(buffer.Length, prefix.Length - _position);
            prefix.AsSpan(_position, length).CopyTo(buffer);
            _position += length;
            return length;
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            _position >= prefix.Length ? await inner.ReadAsync(buffer, cancellationToken) : Read(buffer.Span);

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override void Write(byte[] buffer, int offset, int count) => inner.Write(buffer, offset, count);
        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default) =>
            inner.WriteAsync(buffer, cancellationToken);
        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            inner.WriteAsync(buffer, offset, count, cancellationToken);
        public override void Flush() => inner.Flush();
        public override Task FlushAsync(CancellationToken cancellationToken) => inner.FlushAsync(cancellationToken);
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
