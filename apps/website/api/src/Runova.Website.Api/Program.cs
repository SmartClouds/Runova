using Runova.Website.Api;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Billing;
using Runova.Website.Api.Boards;
using Runova.Website.Api.Cli;
using Runova.Website.Api.CloudMonitoring;
using Runova.Website.Api.Database;
using Runova.Website.Api.Dependencies;
using Runova.Website.Api.Email;
using Runova.Website.Api.Health;
using Runova.Website.Api.Http;
using Runova.Website.Api.Identity;
using Runova.Website.Api.Jobs;
using Runova.Website.Api.Json;
using Runova.Website.Api.Mail;
using Runova.Website.Api.Media;
using Runova.Website.Api.Monitoring;
using Runova.Website.Api.News;
using Runova.Website.Api.Problems;
using Runova.Website.Api.Releases;
using Runova.Website.Api.Remote;
using Runova.Website.Api.Telemetry;
using Runova.Website.Api.Users;
using Runova.Website.Data;
using Scalar.AspNetCore;

// The admin verbs are not configuration, so they stay out of the builder's command line.
var builder = WebApplication.CreateBuilder(AdminCli.IsCommand(args) ? [] : args);

builder.AddWebsiteTelemetry();
builder.Services.AddWebsiteForwardedHeaders();
builder.Services.AddWebsiteData();
builder.Services.AddWebsiteIdentity();
builder.Services.AddAuthRateLimits();
builder.Services.AddWebsiteEmail();
builder.Services.AddWebsiteAccounts();
builder.Services.AddWebsiteApiClients();
builder.Services.AddWebsiteUsers();
builder.Services.AddWebsiteNews();
builder.Services.AddWebsiteMedia();
builder.Services.AddWebsiteReleases();
builder.Services.AddWebsiteDependencies();
builder.Services.AddWebsiteBilling();
builder.AddWebsiteMonitoring();
builder.Services.AddWebsiteCloudMonitoring();
builder.Services.AddWebsiteRemote();
builder.Services.AddWebsiteBoards();
builder.Services.AddWebsiteMail();
builder.Services.AddWebsiteJobs();
builder.Services.AddWebsiteJson();
builder.Services.AddHostedService<MigrateOnStart>();
// After the migrations, which the hosted services run before it in the order they are added.
builder.Services.AddHostedService<AdminFromSettings>();
builder.Services.AddWebsiteProblemDetails();
builder.Services.AddWebsiteHealthChecks();
builder.Services.AddRunovaHealth();
builder.Services.AddOpenApi(options =>
{
    options.AddDocumentTransformer((document, _, _) =>
    {
        document.Info.Title = "Runova Website API";
        document.Info.Version = "v1";
        return Task.CompletedTask;
    });
    options.AddSchemaTransformer(JsonSetup.DescribeTimes);
    options.AddSchemaTransformer(JsonSetup.KeepNullOutOfEnums);
    options.AddOperationTransformer(ProblemDetailsSetup.DescribeEmptyErrors);
});

var app = builder.Build();

if (AdminCli.IsCommand(args))
{
    return await AdminCli.RunAsync(args, app.Services, Console.In, Console.Out, Console.Error);
}

app.UseForwardedHeaders();
// The relay (E62) and the hubs' WebSocket transport.
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(30) });
app.UseWebsiteProblemDetails();
MediaStorage.UseMediaFiles(app);
app.UseHubAccessTokens();
app.UseWebsiteIdentity();

app.MapOpenApi().AllowAnonymous();
if (app.Environment.IsDevelopment() || app.Environment.IsStaging())
{
    app.MapScalarApiReference().AllowAnonymous();
}

app.MapHealth();
app.MapRunovaHealth();
app.MapAppSiteAssociation();
app.MapApiV1();
app.MapNotificationsHub();
app.MapRemoteHub();
app.MapJobsDashboard();

await app.RunAsync();
return 0;
