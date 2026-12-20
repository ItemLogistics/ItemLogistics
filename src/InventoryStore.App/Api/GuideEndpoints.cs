using System.Text.RegularExpressions;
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
        guide.MapGet("/index.html", () => Results.Content(ReadPage(), "text/html; charset=utf-8"));
        guide.MapGet("/{**path}", (string path) =>
            typeof(GuideEndpoints).Assembly.GetManifestResourceStream("guide/" + path) is { } file
                ? Results.Stream(file, Types.TryGetContentType(path, out var type) ? type : "text/plain")
                : Results.NotFound());
    }

    // The guide as it is shown in the app: without the pictures its website loads from other servers. Its resource name
    // is outside "guide/", so /guide/{**path} never serves it unfiltered.
    public static string ReadPage()
    {
        using var stream = typeof(GuideEndpoints).Assembly.GetManifestResourceStream("user-guide.html");
        if (stream is null) return "";
        using var reader = new StreamReader(stream);
        return Regex.Replace(reader.ReadToEnd(), @"<img\b[^>]*\bsrc=""https?:[^>]*>", "");
    }
}
