using System.Buffers;
using System.Text;
using InventoryStore.Infrastructure.Https;

namespace InventoryStore.Tests;

// When the Let's Encrypt service checks and retries (AcmeSchedule), and reading the protocols a
// TLS client offers (TlsClientHello).
public sealed class AcmeScheduleTests
{
    private static readonly TimeSpan Hour = TimeSpan.FromHours(1);
    private static readonly TimeSpan Day = TimeSpan.FromDays(1);

    [Theory]
    [InlineData(null, false, "1.00:00:00")]
    [InlineData("00:00:10", false, "01:00:00")]   // Let's Encrypt: at least an hour
    [InlineData("06:00:00", false, "06:00:00")]
    [InlineData("00:00:10", true, "00:00:10")]    // a test server may be checked more often
    [InlineData("60.00:00:00", false, "30.00:00:00")]
    [InlineData("60.00:00:00", true, "30.00:00:00")]
    public void CheckInterval_IsClamped(string? configured, bool testServer, string expected)
    {
        var interval = AcmeSchedule.CheckInterval(configured is null ? null : TimeSpan.Parse(configured), testServer);
        Assert.Equal(TimeSpan.Parse(expected), interval);
    }

    [Theory]
    [InlineData(null, false, "01:00:00")]
    [InlineData("00:10:00", false, "01:00:00")]   // Let's Encrypt: always an hour
    [InlineData(null, true, "01:00:00")]
    [InlineData("00:10:00", true, "00:10:00")]
    [InlineData("00:00:10", true, "00:05:00")]    // never below 5 minutes
    [InlineData("3.00:00:00", true, "1.00:00:00")]
    public void FirstRetry_IsClamped(string? configured, bool testServer, string expected)
    {
        var retry = AcmeSchedule.FirstRetry(configured is null ? null : TimeSpan.Parse(configured), testServer);
        Assert.Equal(TimeSpan.Parse(expected), retry);
    }

    [Theory]
    [InlineData(0, "01:00:00")]
    [InlineData(1, "01:00:00")]
    [InlineData(2, "02:00:00")]
    [InlineData(3, "04:00:00")]
    [InlineData(5, "16:00:00")]
    [InlineData(6, "1.00:00:00")]
    [InlineData(40, "1.00:00:00")]
    [InlineData(int.MaxValue, "1.00:00:00")]
    public void RetryDelay_DoublesPerFailureInARow_UpToADay(int failures, string expected)
    {
        Assert.Equal(TimeSpan.Parse(expected), AcmeSchedule.RetryDelay(failures, Hour, Day, refused: false));
    }

    [Theory]
    [InlineData(1, "1.00:00:00")]                 // refused: at least the check interval
    [InlineData(4, "1.00:00:00")]
    [InlineData(9, "1.00:00:00")]
    public void RetryDelay_AfterARefusal_WaitsAtLeastTheCheckInterval(int failures, string expected)
    {
        Assert.Equal(TimeSpan.Parse(expected), AcmeSchedule.RetryDelay(failures, Hour, Day, refused: true));
    }

    [Fact]
    public void RetryDelay_NeverBelowFiveMinutes_WhateverTheInterval()
    {
        var shortInterval = TimeSpan.FromSeconds(15);
        Assert.Equal(TimeSpan.FromMinutes(5), AcmeSchedule.RetryDelay(1, TimeSpan.FromSeconds(1), shortInterval, refused: false));
        Assert.Equal(TimeSpan.FromMinutes(5), AcmeSchedule.RetryDelay(1, TimeSpan.FromSeconds(1), shortInterval, refused: true));
        Assert.Equal(TimeSpan.FromMinutes(10), AcmeSchedule.RetryDelay(2, TimeSpan.FromMinutes(5), shortInterval, refused: false));
        Assert.Equal(TimeSpan.FromMinutes(30), AcmeSchedule.RetryDelay(1, TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30), refused: true));
    }

    // A ClientHello as a TLS client sends it, with the server name and the offered protocols.
    private static byte[] ClientHello(string[]? protocols, int recordSplit = 0)
    {
        var extensions = new List<byte>();
        var name = Encoding.ASCII.GetBytes("inventar.example.org");
        Extension(extensions, 0, [.. U16(name.Length + 3), 0, .. U16(name.Length), .. name]);
        if (protocols is not null)
        {
            var list = protocols.SelectMany(p => (byte[])[(byte)p.Length, .. Encoding.ASCII.GetBytes(p)]).ToArray();
            Extension(extensions, 16, [.. U16(list.Length), .. list]);
        }
        byte[] body = [3, 3, .. new byte[32], 0, .. U16(2), 0x13, 0x01, 1, 0, .. U16(extensions.Count), .. extensions];
        byte[] handshake = [1, 0, .. U16(body.Length), .. body];
        if (recordSplit == 0) return Record(handshake);
        return [.. Record(handshake[..recordSplit]), .. Record(handshake[recordSplit..])];

        static byte[] Record(byte[] content) => [22, 3, 1, .. U16(content.Length), .. content];
        static void Extension(List<byte> to, int type, byte[] data) => to.AddRange([.. U16(type), .. U16(data.Length), .. data]);
        static byte[] U16(int value) => [(byte)(value >> 8), (byte)value];
    }

    private static readonly byte[] AcmeTls = Encoding.ASCII.GetBytes("acme-tls/1");

    [Fact]
    public void ClientHello_OfferingAcmeTls_IsRecognised()
    {
        Assert.True(TlsClientHello.OffersProtocol(ClientHello(["acme-tls/1"]), AcmeTls));
        Assert.True(TlsClientHello.OffersProtocol(ClientHello(["h2", "acme-tls/1"]), AcmeTls));
        Assert.True(TlsClientHello.OffersProtocol(new ReadOnlySequence<byte>(ClientHello(["acme-tls/1"])), AcmeTls));
    }

    [Fact]
    public void ClientHello_SplitOverTwoRecords_IsRead()
    {
        Assert.True(TlsClientHello.OffersProtocol(ClientHello(["h2", "acme-tls/1"], recordSplit: 30), AcmeTls));
        Assert.True(TlsClientHello.OffersProtocol(ClientHello(["h2", "acme-tls/1"], recordSplit: 3), AcmeTls));
    }

    [Fact]
    public void ClientHello_OfNormalClients_DoesNotOfferAcmeTls()
    {
        Assert.False(TlsClientHello.OffersProtocol(ClientHello(["h2", "http/1.1"]), AcmeTls));
        Assert.False(TlsClientHello.OffersProtocol(ClientHello(null), AcmeTls));
        Assert.False(TlsClientHello.OffersProtocol(ClientHello(["acme-tls/10"]), AcmeTls));
        Assert.False(TlsClientHello.OffersProtocol(ClientHello(["acme-tls/"]), AcmeTls));
    }

    [Fact]
    public void ClientHello_Damaged_GivesFalse()
    {
        var hello = ClientHello(["acme-tls/1"]);
        for (var length = 0; length < hello.Length; length++)
            Assert.False(TlsClientHello.OffersProtocol(hello.AsSpan(0, length), AcmeTls));
        Assert.False(TlsClientHello.OffersProtocol("GET / HTTP/1.1\r\n\r\n"u8, AcmeTls));
        Assert.False(TlsClientHello.OffersProtocol([], AcmeTls));
        var wrongType = (byte[])hello.Clone();
        wrongType[5] = 2; // ServerHello
        Assert.False(TlsClientHello.OffersProtocol(wrongType, AcmeTls));
    }
}
