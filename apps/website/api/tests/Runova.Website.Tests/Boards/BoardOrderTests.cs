using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class BoardOrderTests
{
    [Theory]
    [InlineData(new long[] { 1, 2, 3 }, new long[] { 3, 1, 2 }, new long[] { 3, 1, 2 })]
    // The boards of one team trade places among themselves, and those between them stay put.
    [InlineData(new long[] { 1, 10, 2, 20, 3 }, new long[] { 3, 2, 1 }, new long[] { 3, 10, 2, 20, 1 })]
    // A board that is gone, or was never theirs, says nothing about the others.
    [InlineData(new long[] { 1, 2, 3 }, new long[] { 3, 99, 1 }, new long[] { 3, 2, 1 })]
    [InlineData(new long[] { 1, 2 }, new long[] { 2 }, new long[] { 1, 2 })]
    [InlineData(new long[] { }, new long[] { 5 }, new long[] { })]
    public void Boards_take_the_places_they_already_had_in_the_order_asked_for(long[] all, long[] wanted, long[] expected) =>
        Assert.Equal(expected, BoardOrder.Arrange(all, wanted));

    [Fact]
    public void Boards_without_a_place_come_after_the_others_as_they_were()
    {
        var places = new Dictionary<string, int?> { ["Alpha"] = null, ["Beta"] = 2, ["Gamma"] = null, ["Zeta"] = 1 };

        Assert.Equal(["Zeta", "Beta", "Alpha", "Gamma"], BoardOrder.InPlace(places.Keys, name => places[name]));
    }
}
