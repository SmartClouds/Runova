using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Time.Testing;
using Runova.Mail.Security;
using Runova.Mail.Tests.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Stand;

/// <summary>
/// The real mail server on a real port, for the browser tests of the panel and the webmail (E160). What
/// is not on this machine is stood in for: Cloudflare, the sending services, runovahq.com, the mail
/// files and the tunnel. A second port, for the tests alone, changes what those have and moves the clock.
/// It writes one line of JSON with both addresses when it is ready, and ends when its input does.
/// </summary>
internal static class Stand
{
    private static readonly TimeSpan _tick = TimeSpan.FromMilliseconds(100);

    private sealed record NewZone(string Name, string Status = "active");

    private sealed record TextOf(string Text);

    private sealed record NewRecord(string Type, string Content, int? Priority);

    private sealed record NewPerson(string Email, string Role = MailRoles.User);

    private sealed record NewMail(string To, string Subject, string From = "kim@example.org", string Text = "Some words.", string? Id = null, string? Raw = null);

    private static async Task Main(string[] args)
    {
        // --web is the folder of the panel. The desktop's tests install the server, so there the app
        // chose the port and the code of it.
        var settings = new ConfigurationBuilder().AddCommandLine(args).Build();
        var web = settings["web"] is { } folder ? Path.GetFullPath(folder) : null;
        var code = settings["code"] ?? MailFactory.SetupCode;
        var data = Path.Combine(Path.GetTempPath(), "runova-mail-tests", "stand-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(data);

        // The people in front of the browser live in the present, and can still skip an hour.
        var time = new FakeTimeProvider(DateTimeOffset.UtcNow);
        await using var factory = new MailFactory
        {
            DataDirectory = data,
            Time = time,
            WebFolder = web,
            Code = code,
            Cloudflared = await TunnelAsync(data),
        };
        factory.UseKestrel(int.Parse(settings["port"] ?? "0", CultureInfo.InvariantCulture));
        factory.StartServer();
        factory.PublicSide = new BackHome(factory.RealAddress);
        using var clock = new Timer(_ => time.Advance(_tick), null, _tick, _tick);

        using var client = new HttpClient { BaseAddress = factory.RealAddress };
        await using var control = Control(factory, client, time);
        await control.StartAsync();
        Console.WriteLine(JsonSerializer.Serialize(new
        {
            url = $"http://localhost:{factory.RealAddress.Port}",
            control = control.Urls.First(),
            setupCode = code,
            password = MailFactory.Password,
            cloudflareToken = FakeCloudflare.Token,
            resendKey = FakeSenders.ResendKey,
        }));

        while (await Console.In.ReadLineAsync() is not null)
        {
        }

        await control.StopAsync();
    }

    private static WebApplication Control(MailFactory factory, HttpClient client, FakeTimeProvider time)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var app = builder.Build();
        var world = new MailWorld(factory);

        app.MapPost("/zones", (NewZone zone) => factory.Cloudflare.AddZone(zone.Name, zone.Status).Id);
        app.MapPost("/zones/{name}/records", (string name, NewRecord record) =>
        {
            var zone = factory.Cloudflare.Zones.Single(one => one.Name == name);
            factory.Cloudflare.AddRecord(zone, record.Type, name, record.Content, record.Priority);
        });
        app.MapPut("/cloudflare-token", (TextOf token) => factory.Cloudflare.OtherToken = token.Text);
        app.MapGet("/zones/{name}", (string name) => FakeCloudflare.Lines(factory.Cloudflare.Zones.Single(one => one.Name == name)));
        app.MapPost("/people", async (NewPerson person) =>
        {
            if (person.Role == MailRoles.User)
            {
                await world.PersonAsync(person.Email);
            }
            else
            {
                await factory.AddUserAsync(person.Email, person.Role);
            }
        });
        app.MapPost("/mail", async (NewMail mail) =>
        {
            var raw = mail.Raw is { } given
                ? Convert.FromBase64String(given)
                : MailWorld.Message(mail.Id ?? Guid.NewGuid().ToString("N") + "@example.org", mail.Subject, mail.From, mail.To, mail.Text);
            using var answer = await CloudflareWorld.IngestAsync(factory, client, raw, mail.From, mail.To);
            return (int)answer.StatusCode;
        });
        app.MapGet("/sent", () => factory.Senders.Sent.Select(sent => new JsonObject { ["provider"] = sent.Provider, ["body"] = JsonNode.Parse(sent.Body.GetRawText()) }));
        app.MapPost("/clock/{seconds:int}", (int seconds) => time.Advance(TimeSpan.FromSeconds(seconds)));
        return app;
    }

    private static async Task<string> TunnelAsync(string folder)
    {
        var script = Path.Combine(AppContext.BaseDirectory, "tunnel.mjs");
        var program = Path.Combine(folder, OperatingSystem.IsWindows() ? "cloudflared.cmd" : "cloudflared");
        await File.WriteAllTextAsync(program, string.Create(
            CultureInfo.InvariantCulture, $"{(OperatingSystem.IsWindows() ? $"@node \"{script}\" %*\r\n" : $"#!/bin/sh\nexec node \"{script}\" \"$@\"\n")}"));
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(program, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }

        return program;
    }

    /// <summary>The server's public address leads to the server, as it does through a tunnel that works.</summary>
    private sealed class BackHome(Uri server) : DelegatingHandler(new HttpClientHandler { AllowAutoRedirect = false })
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            request.Headers.Host = request.RequestUri!.Authority;
            request.RequestUri = new Uri(server, request.RequestUri.PathAndQuery);
            return base.SendAsync(request, cancellationToken);
        }
    }
}
