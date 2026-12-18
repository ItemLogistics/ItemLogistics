using System.ComponentModel.DataAnnotations;
using InventoryStore.Application.Interfaces.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace InventoryStore.App.Pages.Auth;

public class SetupModel : PageModel
{
    private readonly IUserAuthService _authService;
    private readonly ISettingsService _settings;
    private readonly InventoryStore.App.Services.AppTimeZone _appTimeZone;

    [BindProperty]
    public SetupInputModel Input { get; set; } = new();

    public string? ErrorMessage { get; set; }

    public IReadOnlyList<InventoryStore.App.Utilities.TimeZones.TzOption> AvailableTimeZones
        => InventoryStore.App.Utilities.TimeZones.Options;

    public SetupModel(IUserAuthService authService, ISettingsService settings,
        InventoryStore.App.Services.AppTimeZone appTimeZone)
    {
        _authService = authService;
        _settings    = settings;
        _appTimeZone = appTimeZone;
    }

    public async Task<IActionResult> OnGetAsync()
    {
        if (!await _authService.IsSetupRequiredAsync())
            return RedirectToPage("/Index");
        return Page();
    }

    public async Task<IActionResult> OnPostAsync([FromServices] InventoryStore.App.Node.NodeSessions sessions)
    {
        if (!await _authService.IsSetupRequiredAsync())
            return RedirectToPage("/Index");

        if (!ModelState.IsValid) return Page();

        if (Input.Password != Input.ConfirmPassword)
        {
            ErrorMessage = T("Passwords do not match.");
            return Page();
        }

        try
        {
            var user = await _authService.SetupAdminAsync(
                Input.Username.Trim(), Input.Email, Input.Password, Input.FirstName, Input.LastName);

            // Persist the account's time zone chosen during setup (empty = use each viewer's device).
            var tz = Input.TimeZoneId?.Trim();
            if (!string.IsNullOrEmpty(tz) && InventoryStore.App.Utilities.TimeZones.IsValid(tz))
            {
                await _settings.SetAsync(InventoryStore.App.Services.AppTimeZone.SettingKey, tz);
                _appTimeZone.Set(tz);
            }

            await sessions.StartAsync(user.Id, user.Username, false, HttpContext); // should Node not do it, /Index sends to sign in

            return RedirectToPage("/Index");
        }
        catch (Exception ex)
        {
            ErrorMessage = ex.Message;
            return Page();
        }
    }

    public class SetupInputModel
    {
        public string? FirstName { get; set; }
        public string? LastName { get; set; }

        [Required(ErrorMessage = "This field is required."), MinLength(3, ErrorMessage = "Use at least {1} characters."), MaxLength(100, ErrorMessage = "Use at most {1} characters.")]
        public string Username { get; set; } = string.Empty;

        [EmailAddress(ErrorMessage = "Enter a valid email address.")]
        public string? Email { get; set; }

        [Required(ErrorMessage = "This field is required."), MinLength(8, ErrorMessage = "Use at least {1} characters.")]
        public string Password { get; set; } = string.Empty;

        [Required(ErrorMessage = "This field is required.")]
        public string ConfirmPassword { get; set; } = string.Empty;

        // IANA time zone id for the account's location (empty = use each viewer's device zone).
        public string? TimeZoneId { get; set; }
    }
}
