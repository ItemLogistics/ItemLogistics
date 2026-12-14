using System.Net;
using System.Security.Cryptography;
using System.Text;

namespace InventoryStore.Application.Services;

/// <summary>
/// Proves that a request to /api/local comes from a program on this computer: it knows the content of a file in the
/// data folder. The address of the connection proves nothing, because tunnels and proxies on this computer connect
/// from here too, on behalf of anybody.
/// </summary>
public sealed class LocalApiSecret
{
    public const string HeaderName = "X-Local-Secret";
    private const string FileName = "local-api.key";
    private const int Length = 64;

    private readonly string _value;

    /// <summary>Why the file could not be read or written, or null. Nobody can know the secret then.</summary>
    public string? Problem { get; }

    private LocalApiSecret(string value, string? problem = null) => (_value, Problem) = (value, problem);

    /// <summary>For the server: reads the secret, the first start creates it.</summary>
    public static LocalApiSecret LoadOrCreate(string dataFolder)
    {
        var secret = RandomNumberGenerator.GetHexString(Length);
        try
        {
            if (Read(dataFolder) is { } existing) return new LocalApiSecret(existing);

            Directory.CreateDirectory(dataFolder);
            var path = Path.Combine(dataFolder, FileName);
            File.Delete(path);
            var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using var writer = new StreamWriter(path, Encoding.ASCII, options);
            writer.Write(secret);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // /api/local stays closed, everything else works
            return new LocalApiSecret(secret, ex.Message);
        }
        return new LocalApiSecret(secret);
    }

    /// <summary>For programs on this computer: the secret to send, or null if there is none or it cannot be read.</summary>
    public static string? Read(string dataFolder)
    {
        try
        {
            return File.ReadAllText(Path.Combine(dataFolder, FileName)).Trim() is { Length: Length } value
                   && value.All(char.IsAsciiHexDigit) ? value : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>
    /// The secret decides. The address is only a second hurdle: a tunnel on this computer passes it, and behind a
    /// proxy it comes from a header.
    /// </summary>
    public bool Allows(IPAddress? remote, string? given) =>
        remote is not null && IPAddress.IsLoopback(remote) && Matches(given);

    public bool Matches(string? given) =>
        given is not null
        && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(_value));
}
