using System.Security.Cryptography;

namespace InventoryStore.Application.Services;

/// <summary>What the app still decides about a sign-in; the sign-ins and their rules are Node's since #65 step 5
/// (server/src/signin/rules.ts). Every change of the password, the role or the suspension gives the account a new stamp,
/// and that ends all sign-ins made before, on every device.</summary>
public static class SignInRules
{
    public const string AccountClaimType = "account";

    /// <summary>
    /// The account itself, not only its id: the id and the moment the account was made. Stable for the account, also
    /// after a restore of a backup that has it; a new account that gets the id of a removed one (a restore of an older
    /// backup, a new database) was made at another moment and has another key. A page keeps what belongs to the account
    /// under it (the open "Scan several" booking), and the server refuses it from a page of another account.
    /// </summary>
    public static string AccountKey(int id, DateTime createdAt) => $"{id}-{createdAt.Ticks:x}";

    public static string NewStamp() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
}
