using System.Text.Json;
using InventoryStore.Infrastructure.Security;

namespace InventoryStore.Tests;

// Where the keys of the old sign-in cookies come from; the bridge (#65 step 5, NodeSessionHandler) still reads them.
public class SignInCheckTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), $"signin-keys-{Guid.NewGuid():N}");

    public void Dispose()
    {
        if (Directory.Exists(_root)) Directory.Delete(_root, recursive: true);
    }

    [Fact]
    public void TheOldKeys_AreWhereAspNetKeptThemByDefault()
    {
        Assert.Equal(Path.Combine("/srv/local", "ASP.NET", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder("/srv/local", "/home/app"));
        Assert.Equal(Path.Combine("/home/app", ".aspnet", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder(null, "/home/app"));
        Assert.Equal(Path.Combine("/home/app", ".aspnet", "DataProtection-Keys"),
            SignInKeyFolder.DefaultFolder("", "/home/app"));
        Assert.Null(SignInKeyFolder.DefaultFolder(null, null));
    }

    private (string old, string keys) Folders()
    {
        var old = Directory.CreateDirectory(Path.Combine(_root, "old")).FullName;
        var keys = Directory.CreateDirectory(Path.Combine(_root, SignInKeyFolder.Name)).FullName;
        File.WriteAllText(Path.Combine(old, "key-1.xml"), "one");
        File.WriteAllText(Path.Combine(old, "key-2.xml"), "two");
        File.WriteAllText(Path.Combine(old, "other.txt"), "not a key");
        return (old, keys);
    }

    [Fact]
    public void TheOldKeys_AreCopiedIntoAnEmptyFolder()
    {
        var (old, keys) = Folders();

        Assert.Equal(2, SignInKeyFolder.TakeOver(old, keys));

        Assert.Equal(["key-1.xml", "key-2.xml"], Directory.GetFiles(keys).Select(Path.GetFileName).Order());
        Assert.Equal("one", File.ReadAllText(Path.Combine(keys, "key-1.xml")));
        Assert.Equal(3, Directory.GetFiles(old).Length);
    }

    [Fact]
    public void TheOldKeys_AreNotCopiedOnceTheFolderHasAKey()
    {
        var (old, keys) = Folders();
        File.WriteAllText(Path.Combine(keys, "key-1.xml"), "new");

        Assert.Equal(0, SignInKeyFolder.TakeOver(old, keys));

        Assert.Single(Directory.GetFiles(keys));
        Assert.Equal("new", File.ReadAllText(Path.Combine(keys, "key-1.xml")));
    }

    [Fact]
    public void WithoutOldKeys_NothingHappens()
    {
        var (_, keys) = Folders();

        Assert.Equal(0, SignInKeyFolder.TakeOver(null, keys));
        Assert.Equal(0, SignInKeyFolder.TakeOver(Path.Combine(_root, "missing"), keys));
        Assert.Empty(Directory.GetFiles(keys));
    }

    // Node writes the hashes of a reset through the link (#65 step 8i); the current-password check of Settings still checks them here
    public static TheoryData<string, string> NodeHashes() => new(JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory,
        "node-password-hashes.json"))).RootElement.EnumerateArray().Select(h => (h.GetProperty("password").GetString()!, h.GetProperty("hash").GetString()!)));

    [Theory]
    [MemberData(nameof(NodeHashes))]
    public void TheHashesNodeMakes_AreChecked(string password, string hash)
    {
        Assert.True(new PasswordHasher().Verify(password, hash));
        Assert.False(new PasswordHasher().Verify(password + "x", hash));
    }
}
