using Runova.Website.Core.News;
using Runova.Website.Core.Paging;

namespace Runova.Website.Core.Posts;

/// <summary>The orders <c>GET /api/v1/posts</c> can sort by.</summary>
public enum PostSort
{
    /// <summary><c>-publishedAt</c>, the default.</summary>
    Newest,

    /// <summary><c>publishedAt</c>.</summary>
    Oldest,

    /// <summary><c>title</c>.</summary>
    Title,

    /// <summary><c>-title</c>.</summary>
    TitleDescending,
}

/// <summary>
/// A checked post list query: any of the tag slugs, a full-text search, and statuses for staff.
/// No <see cref="Statuses"/> means the public view: published posts whose time has come.
/// </summary>
public sealed record PostListQuery(IReadOnlyList<string> Tags, string? Search, PostSort Sort, IReadOnlyList<NewsStatus> Statuses, PageRequest Page)
{
    private static readonly SortValues<PostSort> _sorts = new(
        PostSort.Newest,
        ("-publishedAt", PostSort.Newest),
        ("publishedAt", PostSort.Oldest),
        ("title", PostSort.Title),
        ("-title", PostSort.TitleDescending));

    /// <summary>Every bad value is named in <paramref name="errors"/> by its query parameter, and the query must then not be used.</summary>
    public static PostListQuery Parse(string[]? tag, string? q, string? sort, string[]? status, int? page, int? pageSize, out Dictionary<string, string[]> errors)
    {
        var paging = PageRequest.Parse(page, pageSize, out errors);

        var search = string.IsNullOrWhiteSpace(q) ? null : q.Trim();
        if (search is { Length: < NewsListQuery.MinSearch or > NewsListQuery.MaxSearch })
        {
            errors["q"] = [$"q is {NewsListQuery.MinSearch} to {NewsListQuery.MaxSearch} characters."];
        }

        var order = _sorts.Parse(sort, errors);

        var statuses = new List<NewsStatus>();
        foreach (var value in (status ?? []).Distinct(StringComparer.Ordinal))
        {
            if (ApiEnums.TryParse<NewsStatus>(value, out var parsed))
            {
                statuses.Add(parsed);
            }
            else
            {
                errors["status"] = [.. errors.GetValueOrDefault("status") ?? [], $"Unknown status '{value}'."];
            }
        }

        return new PostListQuery([.. (tag ?? []).Distinct(StringComparer.Ordinal)], search, order, statuses, paging);
    }
}
