using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Inventory;

// Items are edited in a window on the list. This address is kept because the scanner links to it.
[Authorize(Roles = "Admin,Manager")]
public class EditModel : PageModel
{
    public IActionResult OnGet(int id) => RedirectToPage("/Inventory/Index", new { open = id });
}
