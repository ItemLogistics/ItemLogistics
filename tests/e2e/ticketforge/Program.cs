// The sign-in cookies from before #65 step 5 (.AspNetCore.Cookies), read and written with the keys of the data folder, for
// the tests of the bridge that swaps them for a session (t-bridge, t-copied-cookie):
// ticketforge <keysdir> show <cookie>        prints issued/expires/persistent and claims
// ticketforge <keysdir> age <cookie> <hours> moves issued and expires back by <hours>, prints the new cookie
// ticketforge <keysdir> make <json>          prints a new cookie with the claims the app wrote (SignInCookie, removed in
//   step 5c): {"userId","username","name","role","stamp","createdAt" (Users.CreatedAt as stored, for the account claim;
//   null leaves the claim out),"persistent","issued","expires" (unix ms)}
using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
var provider = DataProtectionProvider.Create(new DirectoryInfo(args[0]), b => b.SetApplicationName("InventoryStore"));
var format = new TicketDataFormat(provider.CreateProtector(
    "Microsoft.AspNetCore.Authentication.Cookies.CookieAuthenticationMiddleware", "Cookies", "v2"));
if (args[1] == "make")
{
    var m = JsonDocument.Parse(args[2]).RootElement;
    var text = (string name) => m.GetProperty(name).ToString();
    List<Claim> claims = [new(ClaimTypes.NameIdentifier, text("userId")), new(ClaimTypes.Name, text("name")), new("username", text("username")),
        new(ClaimTypes.Role, text("role")), new("stamp", text("stamp"))];
    // As SignInRules.AccountKey: the id and the moment the account was made, read as the app reads it
    if (m.GetProperty("createdAt").ValueKind == JsonValueKind.String)
        claims.Add(new("account", $"{text("userId")}-{DateTime.Parse(text("createdAt"), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal).Ticks:x}"));
    var properties = new AuthenticationProperties
    {
        IsPersistent = m.GetProperty("persistent").GetBoolean(),
        IssuedUtc = DateTimeOffset.FromUnixTimeMilliseconds(m.GetProperty("issued").GetInt64()),
        ExpiresUtc = DateTimeOffset.FromUnixTimeMilliseconds(m.GetProperty("expires").GetInt64()),
    };
    Console.WriteLine(format.Protect(new AuthenticationTicket(new ClaimsPrincipal(new ClaimsIdentity(claims, "Cookies")), properties, "Cookies")));
    return;
}
var ticket = format.Unprotect(Uri.UnescapeDataString(args[2])) ?? throw new Exception("cannot read cookie");
if (args[1] == "show")
{
    Console.WriteLine($"issued={ticket.Properties.IssuedUtc:o} expires={ticket.Properties.ExpiresUtc:o} persistent={ticket.Properties.IsPersistent}");
    foreach (var c in ticket.Principal.Claims) Console.WriteLine($"{c.Type}={c.Value}");
}
else
{
    var back = TimeSpan.FromHours(double.Parse(args[3], CultureInfo.InvariantCulture)); // "7.9", also under a German locale
    ticket.Properties.IssuedUtc -= back;
    ticket.Properties.ExpiresUtc -= back;
    Console.WriteLine(format.Protect(ticket));
}
