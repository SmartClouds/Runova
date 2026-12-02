using Runova.Website.Core.Paging;

namespace Runova.Website.Core.Users;

/// <summary>The orders <c>GET /api/v1/users</c> can sort by.</summary>
public enum UserSort
{
    /// <summary>No <c>sort</c>: the oldest account first.</summary>
    Id,

    /// <summary><c>name</c>.</summary>
    Name,

    /// <summary><c>-name</c>.</summary>
    NameDescending,

    /// <summary><c>lastSignInAt</c>: the longest ago first, then those who never signed in.</summary>
    LastSignIn,

    /// <summary><c>-lastSignInAt</c>: the latest first, then those who never signed in.</summary>
    LastSignInDescending,
}

public static class UserSorts
{
    public static readonly SortValues<UserSort> Values = new(
        UserSort.Id,
        ("name", UserSort.Name),
        ("-name", UserSort.NameDescending),
        ("lastSignInAt", UserSort.LastSignIn),
        ("-lastSignInAt", UserSort.LastSignInDescending));
}
