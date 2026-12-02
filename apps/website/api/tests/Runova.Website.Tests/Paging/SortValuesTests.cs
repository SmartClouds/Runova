using Runova.Website.Core.ApiClients;
using Runova.Website.Core.Billing;
using Runova.Website.Core.Posts;
using Runova.Website.Core.Users;

namespace Runova.Website.Tests.Paging;

public class SortValuesTests
{
    [Theory]
    [InlineData(null, UserSort.Id)]
    [InlineData("name", UserSort.Name)]
    [InlineData("-name", UserSort.NameDescending)]
    [InlineData("lastSignInAt", UserSort.LastSignIn)]
    [InlineData("-lastSignInAt", UserSort.LastSignInDescending)]
    public void Users_take_the_contract_values(string? text, UserSort expected)
    {
        var errors = new Dictionary<string, string[]>();

        Assert.Equal(expected, UserSorts.Values.Parse(text, errors));
        Assert.Empty(errors);
    }

    [Theory]
    [InlineData(null, ApiClientSort.Id)]
    [InlineData("name", ApiClientSort.Name)]
    [InlineData("-name", ApiClientSort.NameDescending)]
    [InlineData("lastUsedAt", ApiClientSort.LastUsed)]
    [InlineData("-lastUsedAt", ApiClientSort.LastUsedDescending)]
    public void Api_clients_take_the_contract_values(string? text, ApiClientSort expected)
    {
        var errors = new Dictionary<string, string[]>();

        Assert.Equal(expected, ApiClientSorts.Values.Parse(text, errors));
        Assert.Empty(errors);
    }

    [Theory]
    [InlineData(null, PaymentSort.Newest)]
    [InlineData("-createdAt", PaymentSort.Newest)]
    [InlineData("createdAt", PaymentSort.Oldest)]
    [InlineData("amountCents", PaymentSort.Amount)]
    [InlineData("-amountCents", PaymentSort.AmountDescending)]
    [InlineData("email", PaymentSort.Email)]
    [InlineData("-email", PaymentSort.EmailDescending)]
    public void Payments_take_the_contract_values(string? text, PaymentSort expected)
    {
        var errors = new Dictionary<string, string[]>();

        Assert.Equal(expected, PaymentSorts.Values.Parse(text, errors));
        Assert.Empty(errors);
    }

    [Theory]
    [InlineData(null, PostSort.Newest)]
    [InlineData("-publishedAt", PostSort.Newest)]
    [InlineData("publishedAt", PostSort.Oldest)]
    [InlineData("title", PostSort.Title)]
    [InlineData("-title", PostSort.TitleDescending)]
    public void Posts_take_the_contract_values(string? text, PostSort expected)
    {
        var query = PostListQuery.Parse(null, null, text, null, null, null, out var errors);

        Assert.Equal(expected, query.Sort);
        Assert.Empty(errors);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Name")]
    [InlineData("name ")]
    [InlineData("'; DROP TABLE x; --")]
    [InlineData("' OR '1'='1")]
    [InlineData("%")]
    [InlineData("_")]
    public void Any_other_text_names_sort_and_keeps_the_default(string text)
    {
        var errors = new Dictionary<string, string[]>();

        Assert.Equal(UserSort.Id, UserSorts.Values.Parse(text, errors));

        Assert.Equal(["sort"], errors.Keys);
        Assert.Equal(["sort is name, -name, lastSignInAt or -lastSignInAt."], errors["sort"]);
    }
}
