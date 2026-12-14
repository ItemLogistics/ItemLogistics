using InventoryStore.App.Ai;
using Microsoft.AspNetCore.StaticFiles;

namespace InventoryStore.App.Api;

/// <summary>
/// The user guide, shown in the frame of /UserGuide. It is built into the program, so it needs no internet
/// and always matches the installed version.
/// </summary>
public static class GuideEndpoints
{
    private static readonly FileExtensionContentTypeProvider Types = new();

    public static void MapGuide(this IEndpointRouteBuilder endpoints)
    {
        var guide = endpoints.MapGroup("/guide").RequireAuthorization();
        guide.MapGet("/index.html", () => Results.Content(HelpKnowledgeBase.ReadPage(), "text/html; charset=utf-8"));
        guide.MapGet("/{**path}", (string path) =>
            typeof(GuideEndpoints).Assembly.GetManifestResourceStream("guide/" + path) is { } file
                ? Results.Stream(file, Types.TryGetContentType(path, out var type) ? type : "text/plain")
                : Results.NotFound());
    }
}
