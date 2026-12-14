using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc.Filters;

namespace InventoryStore.App.Infrastructure;

/// <summary>
/// Lets an admin upload a backup larger than the 30 MB the web server takes by default. A handler cannot have its
/// own limit, so this is for the page and looks at the handler. Nobody else gets the higher limit.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public sealed class BackupUploadLimitAttribute : Attribute, IAuthorizationFilter, IOrderedFilter
{
    private const long MaxBytes = 1024L * 1024 * 1024;

    // Before the check of the form token, which reads the upload.
    public int Order => 900;

    public void OnAuthorization(AuthorizationFilterContext context)
    {
        var http = context.HttpContext;
        if (!http.User.IsInRole("Admin") || http.Request.Query["handler"] != "RestoreBackup") return;

        if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } size)
            size.MaxRequestBodySize = MaxBytes;
        http.Features.Set<IFormFeature>(new FormFeature(http.Request, new FormOptions { MultipartBodyLengthLimit = MaxBytes }));
    }
}
