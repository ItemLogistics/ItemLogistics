using System.Net;
using InventoryStore.Application.Services;

namespace InventoryStore.Tests;

public sealed class LocalApiSecretTests : IDisposable
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
    private string KeyFile => Path.Combine(_folder, "local-api.key");

    public void Dispose()
    {
        if (Directory.Exists(_folder)) Directory.Delete(_folder, recursive: true);
    }

    [Fact]
    public void OnlyTheContentOfTheFile_Matches()
    {
        var secret = LocalApiSecret.LoadOrCreate(_folder);
        var value = LocalApiSecret.Read(_folder)!;

        Assert.True(secret.Matches(value));
        Assert.False(secret.Matches(null));
        Assert.False(secret.Matches(""));
        Assert.False(secret.Matches(value[1..]));
        Assert.False(secret.Matches(value + "0"));
        Assert.False(secret.Matches(new string('0', value.Length)));
    }

    [Fact]
    public void TheSecret_SurvivesARestart_AndDiffersBetweenInstallations()
    {
        LocalApiSecret.LoadOrCreate(_folder);
        var value = LocalApiSecret.Read(_folder);
        Assert.True(LocalApiSecret.LoadOrCreate(_folder).Matches(value));

        File.Delete(KeyFile);
        Assert.False(LocalApiSecret.LoadOrCreate(_folder).Matches(value));
    }

    [Theory]
    [InlineData("")]
    [InlineData("1234")]
    [MemberData(nameof(WrongContentOfTheRightLength))]
    public void ADamagedFile_IsReplaced(string content)
    {
        Directory.CreateDirectory(_folder);
        File.WriteAllText(KeyFile, content);

        var secret = LocalApiSecret.LoadOrCreate(_folder);

        Assert.False(secret.Matches(content));
        Assert.True(secret.Matches(LocalApiSecret.Read(_folder)));
    }

    // NUL bytes are what a power cut can leave behind
    public static TheoryData<string> WrongContentOfTheRightLength => new() { new string('\0', 64), new string('x', 64) };

    [Theory]
    [InlineData("127.0.0.1", true)]
    [InlineData("::1", true)]
    [InlineData("::ffff:127.0.0.1", true)]
    [InlineData("192.168.1.20", false)]
    [InlineData(null, false)]
    public void TheSecret_IsNeededOnThisComputer_AndUselessElsewhere(string? address, bool local)
    {
        var secret = LocalApiSecret.LoadOrCreate(_folder);
        var remote = address is null ? null : IPAddress.Parse(address);

        Assert.Equal(local, secret.Allows(remote, LocalApiSecret.Read(_folder)));
        Assert.False(secret.Allows(remote, null));
        Assert.False(secret.Allows(remote, ""));
        Assert.False(secret.Allows(remote, new string('0', 64)));
    }

    [Fact]
    public void WithoutAFile_NothingMatches()
    {
        // A file where the folder should be: it cannot be written
        File.WriteAllText(_folder, "");
        try
        {
            var secret = LocalApiSecret.LoadOrCreate(_folder);
            Assert.NotNull(secret.Problem);
            Assert.Null(LocalApiSecret.Read(_folder));
            Assert.False(secret.Matches(""));
            Assert.False(secret.Matches(null));
        }
        finally { File.Delete(_folder); }
    }

    [Fact]
    public void OnLinux_OnlyTheServiceUserCanReadIt()
    {
        if (OperatingSystem.IsWindows()) return;
        LocalApiSecret.LoadOrCreate(_folder);
        Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(KeyFile));
    }
}
