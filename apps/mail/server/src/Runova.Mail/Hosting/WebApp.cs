using Microsoft.Extensions.FileProviders;
using Microsoft.Net.Http.Headers;

namespace Runova.Mail.Hosting;

/// <summary>
/// Hands out the web app (E160): the admin panel and the webmail, which are one page. The image has it
/// beside the server. Without the files the server still answers the apps.
/// </summary>
internal static class WebApp
{
    public const string FolderKey = "Mail:WebFolder";

    private const string Page = "index.html";

    /// <summary>
    /// Styles may be inline, as the components and letters have them. Scripts never. Pictures may come from
    /// the internet, for the letters whose reader asked for them.
    /// </summary>
    private static readonly string _policy = string.Join("; ",
    [
        "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self'",
        "connect-src 'self'", "manifest-src 'self'", "frame-src 'self'", "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ]);

    /// <summary>Before anything else looks at a request, as none of it is secret.</summary>
    public static void UseWebFiles(this WebApplication app)
    {
        if (Files(app) is { } files)
        {
            app.UseStaticFiles(files);
        }
    }

    /// <summary>The page, at every address that nothing else has. Its own router knows the rest.</summary>
    public static void MapWebPage(this WebApplication app)
    {
        if (Files(app) is { } files)
        {
            app.MapFallbackToFile(Page, files).AllowAnonymous();
        }
    }

    private static StaticFileOptions? Files(WebApplication app)
    {
        var folder = app.Configuration[FolderKey] is { Length: > 0 } configured ? configured : Path.Combine(AppContext.BaseDirectory, "wwwroot");
        return File.Exists(Path.Combine(folder, Page))
            ? new StaticFileOptions { FileProvider = new PhysicalFileProvider(Path.GetFullPath(folder)), OnPrepareResponse = Prepare }
            : null;
    }

    private static void Prepare(Microsoft.AspNetCore.StaticFiles.StaticFileResponseContext file)
    {
        var headers = file.Context.Response.Headers;
        headers[HeaderNames.XContentTypeOptions] = "nosniff";
        headers[HeaderNames.CacheControl] = file.Context.Request.Path.StartsWithSegments("/assets", StringComparison.Ordinal)
            ? "public, max-age=31536000, immutable"
            : "no-cache";
        if (file.File.Name == Page)
        {
            headers[HeaderNames.ContentSecurityPolicy] = _policy;
            headers["Referrer-Policy"] = "no-referrer";
            headers["Cross-Origin-Opener-Policy"] = "same-origin";
            headers["Permissions-Policy"] = "camera=(), geolocation=(), microphone=()";
        }
    }
}
