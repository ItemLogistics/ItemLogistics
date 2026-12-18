using InventoryStore.App.Node;
using InventoryStore.Application.Services;
using InventoryStore.Infrastructure.Data;

namespace InventoryStore.App.Api;

// The anonymous probe the server's update timer polls after every release. A release that cannot reach its
// database never answers 200, so the previous version is restored. The force-HTTPS redirect and the first-run
// redirect both leave this path alone, because the probe is plain HTTP from the same machine.
internal static class HealthEndpoints
{
    internal const string Path = "/health";

    internal static bool IsHealthRequest(PathString path) => path.Equals(Path, StringComparison.OrdinalIgnoreCase);

    internal static IEndpointRouteBuilder MapHealthEndpoint(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet(Path, async (AppDbContext database, NodeServer node, HttpRequest request, HttpResponse response,
            CancellationToken cancel) =>
        {
            response.Headers.CacheControl = "no-store";
            if (!await DatabaseProbe.CanReachAsync(database.Database.CanConnectAsync, cancel))
                return Results.Text("Database unavailable", statusCode: StatusCodes.Status503ServiceUnavailable);
            // /health?node=1, for the update timer, the package check and the tests: Node must answer too. Plain
            // /health, which the pages ask, stays 200 meanwhile: the pages and forms still work, only the routes Node
            // answers give 503 (NodeForwarding.MapRoutes).
            return request.Query["node"] == "1" && !await node.AnswersAsync(cancel)
                ? Results.Text("Node server unavailable", statusCode: StatusCodes.Status503ServiceUnavailable)
                : Results.Text("Healthy");
        });
        return endpoints;
    }
}
