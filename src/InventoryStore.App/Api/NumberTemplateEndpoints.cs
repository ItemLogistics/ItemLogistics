using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Enums;

namespace InventoryStore.App.Api;

internal static class NumberTemplateEndpoints
{
    // The numbers the forms offer. Saving gives the real one, so an offer that is out of date does no harm.
    internal static IEndpointRouteBuilder MapNumberTemplates(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/number-templates", async (NumberKind? kind, INumberTemplateService numbers) =>
        {
            if (!await numbers.IsOnAsync()) return Results.NotFound();
            return Results.Ok((await numbers.GetAllAsync(kind)).Select(t => new { t.Id, t.Next }));
        }).RequireAuthorization(policy => policy.RequireRole("Admin", "Manager"));
        return endpoints;
    }
}
