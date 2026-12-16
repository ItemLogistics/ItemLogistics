// ticketforge <keysdir> show <cookie>        prints issued/expires/persistent and claims
// ticketforge <keysdir> age <cookie> <hours> moves issued and expires back by <hours>, prints the new cookie
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
var provider = DataProtectionProvider.Create(new DirectoryInfo(args[0]), b => b.SetApplicationName("InventoryStore"));
var format = new TicketDataFormat(provider.CreateProtector(
    "Microsoft.AspNetCore.Authentication.Cookies.CookieAuthenticationMiddleware", "Cookies", "v2"));
var ticket = format.Unprotect(Uri.UnescapeDataString(args[2])) ?? throw new Exception("cannot read cookie");
if (args[1] == "show")
{
    Console.WriteLine($"issued={ticket.Properties.IssuedUtc:o} expires={ticket.Properties.ExpiresUtc:o} persistent={ticket.Properties.IsPersistent}");
    foreach (var c in ticket.Principal.Claims) Console.WriteLine($"{c.Type}={c.Value}");
}
else
{
    var back = TimeSpan.FromHours(double.Parse(args[3], System.Globalization.CultureInfo.InvariantCulture)); // "7.9", also under a German locale
    ticket.Properties.IssuedUtc -= back;
    ticket.Properties.ExpiresUtc -= back;
    Console.WriteLine(format.Protect(ticket));
}
