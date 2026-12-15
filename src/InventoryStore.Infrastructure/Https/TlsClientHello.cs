using System.Buffers;

namespace InventoryStore.Infrastructure.Https;

// Reads the protocols (ALPN) a client offers in its TLS ClientHello. The TLS stack only tells the
// server after it has picked the certificate, but for a TLS-ALPN-01 challenge the certificate
// depends on whether the client asks for "acme-tls/1".
public static class TlsClientHello
{
    private const byte HandshakeRecord = 22;
    private const byte ClientHelloMessage = 1;
    private const int AlpnExtension = 16;
    private const int MaxLength = 64 * 1024;

    // True if the ClientHello, as received (in TLS records, possibly several), offers the protocol.
    // Anything that is no well-formed ClientHello gives false.
    public static bool OffersProtocol(ReadOnlySequence<byte> records, ReadOnlySpan<byte> protocol)
    {
        if (records.Length > MaxLength) records = records.Slice(0, MaxLength);
        return OffersProtocol(records.ToArray(), protocol);
    }

    public static bool OffersProtocol(ReadOnlySpan<byte> records, ReadOnlySpan<byte> protocol)
    {
        // The handshake message can be split over several records: join their contents.
        var handshake = new List<byte>();
        while (records.Length >= 5 && records[0] == HandshakeRecord)
        {
            var length = records[3] << 8 | records[4];
            var content = records[5..];
            if (content.Length < length) length = content.Length;
            foreach (var b in content[..length]) handshake.Add(b);
            records = content[length..];
        }

        var message = new Reader(handshake.ToArray());
        if (message.Byte() != ClientHelloMessage) return false;
        var hello = message.Bytes(message.Number(3));

        hello.Skip(2 + 32);             // version, random
        hello.Skip(hello.Byte());       // session id
        hello.Skip(hello.Number(2));    // cipher suites
        hello.Skip(hello.Byte());       // compression methods
        var extensions = hello.Bytes(hello.Number(2));
        while (extensions.Ok && extensions.Left > 0)
        {
            var type = extensions.Number(2);
            var data = extensions.Bytes(extensions.Number(2));
            if (type != AlpnExtension) continue;

            var names = data.Bytes(data.Number(2));
            while (names.Ok && names.Left > 0)
                if (names.Bytes(names.Byte()).Is(protocol)) return true;
        }
        return false;
    }

    // Reads big-endian fields; once something is missing, Ok is false and everything reads as empty.
    private sealed class Reader(byte[] data, int start = 0, int end = -1)
    {
        private int _position = start;
        private readonly int _end = end < 0 ? data.Length : end;

        public bool Ok { get; private set; } = true;
        public int Left => _end - _position;

        public int Byte() => Number(1);

        public int Number(int length)
        {
            if (!Take(length)) return 0;
            var value = 0;
            for (var i = _position - length; i < _position; i++) value = value << 8 | data[i];
            return value;
        }

        public void Skip(int length) => Take(length);

        public Reader Bytes(int length) =>
            Take(length) ? new Reader(data, _position - length, _position) : new Reader([]) { Ok = false };

        public bool Is(ReadOnlySpan<byte> value) => Ok && data.AsSpan(_position, Left).SequenceEqual(value);

        private bool Take(int length)
        {
            if (!Ok || length < 0 || length > Left)
            {
                Ok = false;
                _position = _end;
                return false;
            }
            _position += length;
            return true;
        }
    }
}
