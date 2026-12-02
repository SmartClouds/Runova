using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Core.Billing;
using Runova.Website.Core.Identity;
using Runova.Website.Data;
using Runova.Website.Data.Billing;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Billing;

/// <summary>The Admin's list of every payment, and the orders it can be asked for in.</summary>
public sealed class AdminPaymentsTests(PostgresFixture postgres) : IAsyncLifetime
{
    private const string Payments = "/api/v1/payments";

    private WebsiteApiFactory _factory = null!;

    public async ValueTask InitializeAsync() => _factory = new(await postgres.CreateDatabaseAsync());

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    [Fact]
    public async Task sort_orders_by_time_amount_or_payer_and_refuses_anything_else()
    {
        var admin = await TestUsers.SignedInClientAsync(_factory, await TestUsers.CreateAsync(_factory.Services, Roles.Admin));
        var one = await TestUsers.CreateAsync(_factory.Services);
        var two = await TestUsers.CreateAsync(_factory.Services);
        var (low, high) = string.CompareOrdinal(one.Email, two.Email) < 0 ? (one, two) : (two, one);
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var plan = await db.AccountTypes.Select(t => t.Id).FirstAsync(TestContext.Current.CancellationToken);
            var start = new DateTimeOffset(2026, 10, 1, 8, 0, 0, TimeSpan.Zero);
            Payment Paid(string order, long userId, long cents, int day) => new()
            {
                OrderId = order,
                UserId = userId,
                AccountTypeId = plan,
                AmountCents = cents,
                Provider = "nowpayments",
                Status = PaymentStatuses.Paid,
                CreatedAt = start.AddDays(day),
            };
            db.Payments.AddRange(Paid("first", high.Id, 900, 0), Paid("second", low.Id, 1500, 1), Paid("third", high.Id, 300, 2));
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }

        async Task<List<string?>> OrdersAsync(string query) =>
            [.. (await ApiClient.ReadJsonAsync(await admin.GetAsync($"{Payments}{query}"), HttpStatusCode.OK))
                .GetProperty("items").EnumerateArray().Select(p => p.GetProperty("orderId").GetString())];

        Assert.Equal(["third", "second", "first"], await OrdersAsync(""));
        Assert.Equal(["third", "second", "first"], await OrdersAsync("?sort=-createdAt"));
        Assert.Equal(["first", "second", "third"], await OrdersAsync("?sort=createdAt"));
        Assert.Equal(["third", "first", "second"], await OrdersAsync("?sort=amountCents"));
        Assert.Equal(["second", "first", "third"], await OrdersAsync("?sort=-amountCents"));
        Assert.Equal(["second", "first", "third"], await OrdersAsync("?sort=email"));
        Assert.Equal(["third", "first", "second"], await OrdersAsync("?sort=-email"));
        Assert.Equal(["second"], await OrdersAsync("?sort=-amountCents&pageSize=1"));

        var hostile = await admin.GetAsync($"{Payments}?sort={Uri.EscapeDataString("'; DROP TABLE payments; --")}");
        var problem = await ProblemAssert.IsProblemAsync(hostile, HttpStatusCode.BadRequest, ProblemAssert.Type("validation-failed"), Payments);

        Assert.Equal(["sort"], problem.GetProperty("errors").EnumerateObject().Select(p => p.Name));
        Assert.Equal(["first", "second", "third"], await OrdersAsync("?sort=createdAt"));
    }
}
