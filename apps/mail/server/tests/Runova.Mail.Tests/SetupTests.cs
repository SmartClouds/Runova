using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests;

public sealed class SetupTests : IDisposable
{
    private readonly MailFactory _factory = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    private Task<HttpResponseMessage> SetUpAsync(string code = MailFactory.SetupCode, string email = MailFactory.OwnerEmail, string password = MailFactory.Password) =>
        _factory.App().PostAsJsonAsync("/api/v1/setup", new { code, email, displayName = "Sam", password }, Cancel);

    private async Task<bool> SetupRequiredAsync() =>
        (await _factory.App().GetFromJsonAsync<HealthDto>("/api/v1/health", Cancel))!.SetupRequired;

    [Fact]
    public async Task The_code_makes_the_first_owner_and_then_stops_working()
    {
        Assert.True(await SetupRequiredAsync());

        Assert.Equal(HttpStatusCode.Created, (await SetUpAsync()).StatusCode);

        Assert.False(await SetupRequiredAsync());
        var tokens = await _factory.SignInAsync(MailFactory.OwnerEmail);
        Assert.Equal(MailRoles.Owner, tokens.Account.Role);
        Assert.Equal("Sam", tokens.Account.DisplayName);
        Assert.Equal("conflict", await (await SetUpAsync(email: "second@example.com")).ProblemAsync());
    }

    [Fact]
    public async Task The_code_may_be_typed_in_any_case_and_without_dashes() =>
        Assert.Equal(HttpStatusCode.Created, (await SetUpAsync(" testsetupcode1234 ")).StatusCode);

    [Theory]
    [InlineData("WRONG-CODE-0000-0000", MailFactory.OwnerEmail, MailFactory.Password)]
    [InlineData("", MailFactory.OwnerEmail, MailFactory.Password)]
    [InlineData(MailFactory.SetupCode, "not an address", MailFactory.Password)]
    [InlineData(MailFactory.SetupCode, MailFactory.OwnerEmail, "short")]
    public async Task A_wrong_code_address_or_password_makes_nobody(string code, string email, string password)
    {
        Assert.Equal("validation-failed", await (await SetUpAsync(code, email, password)).ProblemAsync());

        Assert.True(await SetupRequiredAsync());
        Assert.Equal(0, await _factory.WithDbAsync(db => db.Users.CountAsync(Cancel)));
    }

    /// <summary>AC2.</summary>
    [Fact]
    public async Task Used_many_times_at_once_it_still_makes_one_owner()
    {
        var answers = await Task.WhenAll(Enumerable.Range(0, 8).Select(i => SetUpAsync(email: $"owner{i}@example.com")));

        Assert.Single(answers, answer => answer.StatusCode == HttpStatusCode.Created);
        Assert.Equal(1, await _factory.WithDbAsync(db => db.Users.CountAsync(Cancel)));
    }

    /// <summary>AC1: the folder did not exist before the server started.</summary>
    [Fact]
    public async Task Starting_on_an_empty_folder_makes_a_private_database_in_write_ahead_mode()
    {
        Assert.True(await SetupRequiredAsync());

        var path = MailDatabase.PathIn(_factory.DataDirectory);
        Assert.True(File.Exists(path));
        var mode = await _factory.WithDbAsync(db => db.Database.SqlQuery<string>($"PRAGMA journal_mode").ToListAsync(Cancel));
        Assert.Equal("wal", Assert.Single(mode));
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(path));
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute, File.GetUnixFileMode(_factory.DataDirectory));
        }
    }
}
