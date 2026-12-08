using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// The Files card of a website (T032). Every role reads what changed since the release. Operators
/// start a check. Reading a file's content and marking paths as expected are an Admin's, like the
/// file manager: a preview can show what the files hold, and an expected path stops showing. Both
/// land in the audit trail, the expected one with its reason.
/// </summary>
internal sealed partial class CoreHub
{
    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<SiteFilesInfo> GetSiteFiles(string siteId) =>
        FilesCallAsync(() => fileIntegrity.Files.StatusAsync(SiteIdOf(siteId), Context.ConnectionAborted));

    [Authorize(Policy = CorePolicies.Operator)]
    public async Task<JobInfo> CheckSiteFiles(string siteId)
    {
        var id = SiteIdOf(siteId);
        await FilesCallAsync(() => fileIntegrity.Files.StatusAsync(id, Context.ConnectionAborted));
        return await fileIntegrity.Jobs.StartAsync(id, UserId, Caller.UserName, Context.ConnectionAborted);
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<SiteFilePreview> PreviewSiteFile(SiteFilePreviewRequest request)
    {
        if (request is null || !Enum.IsDefined(request.Source) || string.IsNullOrEmpty(request.Path))
        {
            throw new HubException("Pick a changed file to show.");
        }

        var id = SiteIdOf(request.SiteId);
        var preview = await FilesCallAsync(() => fileIntegrity.Files.PreviewAsync(request with { SiteId = id }, Context.ConnectionAborted));
        await AuditAsync("files.preview", preview.Problem is null ? AuditResult.Success : AuditResult.Failed, id, new()
        {
            ["source"] = request.Source.ToString(),
            ["path"] = request.Path,
            ["container"] = request.Container,
        });
        return preview;
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ExpectSiteFilesResult> ExpectSiteFiles(ExpectSiteFilesRequest request)
    {
        if (request is null)
        {
            throw new HubException("Nothing to mark.");
        }

        var id = SiteIdOf(request.SiteId);
        var result = await FilesCallAsync(() => fileIntegrity.Files.ExpectAsync(request with { SiteId = id }, Caller.UserName, Context.ConnectionAborted));
        var paths = string.Join('\n', (request.Items ?? []).Take(50).Select(item => $"{item?.Source}:{item?.Path}{(item?.Folder == true ? "/" : string.Empty)}"));
        await AuditAsync("files.expect", result.Problems.Length == 0 ? AuditResult.Success : AuditResult.Denied, id, new()
        {
            ["reason"] = result.Problems.Length == 0 ? request.Reason?.Trim() : string.Join(' ', result.Problems),
            ["paths"] = paths,
            ["count"] = (request.Items?.Length ?? 0).ToString(System.Globalization.CultureInfo.InvariantCulture),
        });
        return result;
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<SiteFilesInfo> RemoveSiteFileExpectation(string siteId, long expectationId)
    {
        var id = SiteIdOf(siteId);
        var path = await fileIntegrity.Files.RemoveExpectationAsync(id, expectationId, Context.ConnectionAborted);
        await AuditAsync("files.unexpect", path is null ? AuditResult.Failed : AuditResult.Success, id, new() { ["path"] = path });
        return await FilesCallAsync(() => fileIntegrity.Files.StatusAsync(id, Context.ConnectionAborted));
    }

    private static string SiteIdOf(string? siteId) =>
        siteId is not null && NginxValidator.IsId(siteId) ? siteId : throw new HubException("There is no such website.");

    private static async Task<T> FilesCallAsync<T>(Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (FileCheckException error)
        {
            throw new HubException(error.Message);
        }
    }
}
