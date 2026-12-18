using System.Security.Claims;
using InventoryStore.App.Extensions;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using Microsoft.AspNetCore.Authorization;

namespace InventoryStore.App.Api;

internal static class ScanEndpoints
{
    // The account the page was opened for (SignInRules.AccountKey), sent with every request about a list
    internal const string AccountHeader = "X-Scan-Account";

    internal static IEndpointRouteBuilder MapScanMoves(this IEndpointRouteBuilder endpoints)
    {
        // A list of scanned items, booked in one step: to a person, onto a shelf, or back. The roles are those that may
        // check out, return, use and move one item (MoveService.Roles). A refused row answers 400 with its number and
        // nothing is saved; a list discarded before answers 400 with discarded = true.
        endpoints.MapPost("/api/scan/move", [Authorize] async (
            ScanMoveDto request, HttpRequest http, ClaimsPrincipal user, IMoveService moves) =>
        {
            if (Refused(http, user) is { } refused) return refused;
            var (userId, username) = user.GetIdentity();
            try
            {
                return Results.Ok(await moves.MoveAsync(request, userId, username));
            }
            catch (ScanRowException ex)
            {
                return Results.BadRequest(new { row = ex.Row, error = ex.Message });
            }
            catch (ScanDiscardedException ex)
            {
                return Results.BadRequest(new { row = (int?)null, error = ex.Message, discarded = true });
            }
            catch (Exception ex) when (ex is InvalidOperationException or KeyNotFoundException)
            {
                return Results.BadRequest(new { row = (int?)null, error = ex.Message });
            }
        });

        // Whether a list was booked, for a page that got no answer: the saved answer, or booked = false, and then the list
        // is discarded: its id books nothing any more. Only the own requests of the user, with the same roles as the booking.
        endpoints.MapGet("/api/scan/move/{requestId}", [Authorize] async (
            string requestId, HttpRequest http, ClaimsPrincipal user, IMoveService moves) =>
        {
            if (Refused(http, user) is { } refused) return refused;
            var (userId, _) = user.GetIdentity();
            try
            {
                return await moves.FindAsync(requestId, userId) is { } result
                    ? Results.Ok(new { booked = true, result })
                    : Results.Ok(new { booked = false, result = (ScanMoveResultDto?)null });
            }
            catch (InvalidOperationException ex)
            {
                return Results.BadRequest(new { row = (int?)null, error = ex.Message });
            }
        });
        return endpoints;
    }

    // A list belongs to the account it was made for. Another account signed in on this device meanwhile (in another tab)
    // neither books it nor discards it: 409, and nothing is booked or marked. A caller that names no account (a script)
    // books for the account signed in. This comes before the role: the page of the list then names its owner, also when
    // the account signed in now is a Viewer. It tells nothing but that the page is not of this account, and nothing of
    // a list is read or changed before the role is checked.
    private static IResult? Refused(HttpRequest http, ClaimsPrincipal user) =>
        MoveService.IsOtherAccount(http.Headers[AccountHeader].ToString(), user.AccountKey()) ? OtherAccountAnswer()
        : MayBook(user) ? null
        : Results.Forbid();

    /// <summary>Whether the user may book a list; SessionCsrf skips the token for the others, whom this refuses first.</summary>
    internal static bool MayBook(ClaimsPrincipal user) => MoveService.Roles.Any(user.IsInRole);

    private static IResult OtherAccountAnswer() =>
        Results.Conflict(new { row = (int?)null, error = T("This list belongs to another sign-in.") });
}
