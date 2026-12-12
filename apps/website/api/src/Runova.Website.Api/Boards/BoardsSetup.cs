using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Runova.Website.Api.Identity;

namespace Runova.Website.Api.Boards;

/// <summary>Boards (E138): the services, the routes and how fast one account may change things.</summary>
internal static class BoardsSetup
{
    public const string RateLimitPolicy = "boards";

    /// <summary>Changes a minute per account. Reads are not counted.</summary>
    public const int ChangesPerMinute = 600;

    public static IServiceCollection AddWebsiteBoards(this IServiceCollection services)
    {
        services.AddScoped<BoardGrants>();
        services.AddScoped<BoardReader>();
        services.AddScoped<BoardWrites>();
        services.AddScoped<BoardFeed>();
        services.AddScoped<BoardMarks>();
        services.AddScoped<CardTransfer>();
        services.AddScoped<CardEdits>();
        services.AddScoped<BoardNotices>();
        services.AddSingleton<BoardFileStorage>();
        services.AddScoped<BoardFilesPurgeJob>();
        services.AddScoped<CardReminderJob>();
        services.AddScoped<BoardEmailJob>();
        services.Configure<RateLimiterOptions>(options =>
            options.AddPolicy(RateLimitPolicy, http =>
                HttpMethods.IsGet(http.Request.Method) || http.User.FindFirstValue(ClaimTypes.NameIdentifier) is not { } user
                    ? RateLimitPartition.GetNoLimiter("")
                    : RateLimitPartition.GetTokenBucketLimiter(user, _ => new TokenBucketRateLimiterOptions
                    {
                        TokenLimit = ChangesPerMinute,
                        TokensPerPeriod = ChangesPerMinute,
                        ReplenishmentPeriod = TimeSpan.FromMinutes(1),
                        QueueLimit = 0,
                        AutoReplenishment = true,
                    })));
        return services;
    }

    public static RouteGroupBuilder MapBoards(this RouteGroupBuilder api)
    {
        var boards = api.MapGroup("").RequireAuthorization(Policies.Account).RequireRateLimiting(RateLimitPolicy);
        boards.MapBoardsThemselves();
        boards.MapBoardMembers();
        boards.MapBoardLists();
        boards.MapBoardLabels();
        boards.MapCards();
        boards.MapChecklists();
        boards.MapCardComments();
        boards.MapBoardAttachments();
        boards.MapBoardFields();
        boards.MapCardSearch();
        boards.MapBoardActivities();
        return api;
    }
}
