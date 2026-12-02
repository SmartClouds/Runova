using Runova.Website.Core.Paging;

namespace Runova.Website.Core.ApiClients;

/// <summary>The orders <c>GET /api/v1/api-clients</c> can sort by.</summary>
public enum ApiClientSort
{
    /// <summary>No <c>sort</c>: the oldest client first.</summary>
    Id,

    /// <summary><c>name</c>.</summary>
    Name,

    /// <summary><c>-name</c>.</summary>
    NameDescending,

    /// <summary><c>lastUsedAt</c>: the longest ago first, then those never used.</summary>
    LastUsed,

    /// <summary><c>-lastUsedAt</c>: the latest first, then those never used.</summary>
    LastUsedDescending,
}

public static class ApiClientSorts
{
    public static readonly SortValues<ApiClientSort> Values = new(
        ApiClientSort.Id,
        ("name", ApiClientSort.Name),
        ("-name", ApiClientSort.NameDescending),
        ("lastUsedAt", ApiClientSort.LastUsed),
        ("-lastUsedAt", ApiClientSort.LastUsedDescending));
}
