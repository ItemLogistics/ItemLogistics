using System.Text.Json;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Enums;

namespace InventoryStore.App.Api;

// The Public API's two stock changes under /api/v1, which book stock and stay here until stock moves (#65 step 10). The
// reads, the keys and the document are Node's since step 7h (server/src/modules/public-api); PublicApiFilter asks Node
// for the key check.
internal static class PublicApi
{
    private const int MaxNotesLength = 500;

    internal static IResult Error(int status, string code, string message, int? requested = null, int? available = null) =>
        Results.Json(new ApiErrorResponse(new ApiError(code, message, requested, available)), statusCode: status);

    internal static IEndpointRouteBuilder MapPublicApi(this IEndpointRouteBuilder endpoints)
    {
        var api = endpoints.MapGroup("/api/v1").AddEndpointFilter<PublicApiFilter>();
        // No content-type rule: a body that is not JSON reaches the key check, then ReadBodyAsync's 400 (#80)
        api.MapPost("/consumables/{id:int}/consume", ConsumeAsync);
        api.MapPost("/consumables/{id:int}/restock", RestockAsync);
        return endpoints;
    }

    // ── Handlers ──────────────────────────────────────────────────────────
    private static async Task<IResult> ConsumeAsync(
        int id, HttpContext http, IInventoryService inventory, ICheckoutService checkout)
    {
        var (body, bad) = await ReadBodyAsync<ConsumeItemRequest>(http);
        if (bad is not null) return bad;

        var invalid = Validate(body!.Quantity, body.Notes);
        if (invalid is not null) return invalid;

        var item = await inventory.GetItemAsync(id);
        if (item is null) return ItemNotFound();
        if (item.ItemType != ItemType.Consumable) return NotConsumable(item);

        await checkout.ConsumeAsync(new ConsumeItemDto(id, body.Quantity, Clean(body.Notes)), null, ActorName(http));
        return await ChangeResultAsync(inventory, item, "consume", body.Quantity);
    }

    private static async Task<IResult> RestockAsync(
        int id, HttpContext http, IInventoryService inventory, ICheckoutService checkout)
    {
        var (body, bad) = await ReadBodyAsync<RestockItemRequest>(http);
        if (bad is not null) return bad;

        var invalid = Validate(body!.Quantity, body.Notes);
        if (invalid is not null) return invalid;

        var item = await inventory.GetItemAsync(id);
        if (item is null) return ItemNotFound();
        if (item.ItemType != ItemType.Consumable) return NotConsumable(item);

        await checkout.RestockAsync(new RestockItemDto(id, body.Quantity, Clean(body.Notes)), null, ActorName(http));
        return await ChangeResultAsync(inventory, item, "restock", body.Quantity);
    }

    // ── Helpers ───────────────────────────────────────────────────────────
    // Re-read after the change rather than computing previous - amount, so the response reflects
    // what is actually stored even if another caller changed the stock in between.
    private static async Task<IResult> ChangeResultAsync(IInventoryService inventory, InventoryItemDto before, string change, int amount)
    {
        var after = await inventory.GetItemAsync(before.Id) ?? before;
        return Results.Ok(new StockChangeResponse(
            before.Id, before.Name, before.SKU, change, amount,
            before.Quantity, after.Quantity, after.IsLowStock));
    }

    private static string ActorName(HttpContext http) =>
        "api:" + (http.Items[PublicApiFilter.KeyNameItem] as string ?? "unknown");

    private static string? Clean(string? notes) =>
        string.IsNullOrWhiteSpace(notes) ? null : notes.Trim();

    private static IResult? Validate(int quantity, string? notes)
    {
        if (quantity <= 0)
            return Error(StatusCodes.Status400BadRequest, "INVALID_QUANTITY", "quantity must be a whole number greater than zero.");
        if (notes is { Length: > MaxNotesLength })
            return Error(StatusCodes.Status400BadRequest, "INVALID_REQUEST", $"notes must be {MaxNotesLength} characters or fewer.");
        return null;
    }

    private static async Task<(T? Body, IResult? Error)> ReadBodyAsync<T>(HttpContext http) where T : class
    {
        try
        {
            var body = await http.Request.ReadFromJsonAsync<T>();
            if (body is null)
                return (null, Error(StatusCodes.Status400BadRequest, "INVALID_REQUEST", "A JSON request body is required."));
            return (body, null);
        }
        catch (JsonException)
        {
            return (null, Error(StatusCodes.Status400BadRequest, "INVALID_REQUEST",
                "The request body is not valid JSON. Expected {\"quantity\": 1, \"notes\": \"optional\"}."));
        }
        catch (InvalidOperationException)
        {
            // ReadFromJsonAsync throws this when Content-Type is not JSON.
            return (null, Error(StatusCodes.Status400BadRequest, "INVALID_REQUEST", "Content-Type must be application/json."));
        }
    }

    private static IResult ItemNotFound() =>
        Error(StatusCodes.Status404NotFound, "ITEM_NOT_FOUND", "No item with that id or SKU exists.");

    private static IResult NotConsumable(InventoryItemDto item) =>
        Error(StatusCodes.Status409Conflict, "NOT_CONSUMABLE",
            $"'{item.Name}' is a {item.ItemType.ToString().ToLowerInvariant()} item. The API only handles consumables.");
}
