using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class BoardAccessTests
{
    [Theory]
    // A team board: the team's role decides, and a board role can raise or lower a Member.
    [InlineData("owner", "team", null, BoardLevel.Manage)]
    [InlineData("admin", "team", null, BoardLevel.Manage)]
    [InlineData("member", "team", null, BoardLevel.Write)]
    [InlineData("viewer", "team", null, BoardLevel.Read)]
    [InlineData("member", "team", "admin", BoardLevel.Manage)]
    [InlineData("member", "team", "member", BoardLevel.Write)]
    [InlineData("member", "team", "viewer", BoardLevel.Read)]
    [InlineData("owner", "team", "viewer", BoardLevel.Manage)]
    [InlineData("admin", "team", "viewer", BoardLevel.Manage)]
    // A private board: only the board role counts.
    [InlineData("admin", "private", null, BoardLevel.None)]
    [InlineData("member", "private", null, BoardLevel.None)]
    [InlineData("viewer", "private", null, BoardLevel.None)]
    [InlineData("member", "private", "admin", BoardLevel.Manage)]
    [InlineData("member", "private", "member", BoardLevel.Write)]
    [InlineData("member", "private", "viewer", BoardLevel.Read)]
    [InlineData("admin", "private", "member", BoardLevel.Write)]
    [InlineData("owner", "private", "member", BoardLevel.Write)]
    [InlineData("owner", "private", "admin", BoardLevel.Manage)]
    // An Owner knows a private board is there, and nothing more.
    [InlineData("owner", "private", null, BoardLevel.NameOnly)]
    // A team Viewer never changes anything, whatever the board says.
    [InlineData("viewer", "team", "admin", BoardLevel.Read)]
    [InlineData("viewer", "team", "member", BoardLevel.Read)]
    [InlineData("viewer", "private", "admin", BoardLevel.Read)]
    [InlineData("viewer", "private", "member", BoardLevel.Read)]
    // Not in the team: nothing, even with a board role left behind.
    [InlineData(null, "team", null, BoardLevel.None)]
    [InlineData(null, "team", "admin", BoardLevel.None)]
    [InlineData(null, "private", "admin", BoardLevel.None)]
    public void The_level_follows_the_table(string? teamRole, string visibility, string? boardRole, BoardLevel expected) =>
        Assert.Equal(expected, BoardAccess.For(teamRole, visibility, boardRole));

    [Theory]
    [InlineData("guest", "team", null)]
    [InlineData("OWNER", "team", null)]
    [InlineData("member", "public", null)]
    [InlineData("member", "private", "boss")]
    public void A_value_it_does_not_know_opens_nothing(string teamRole, string visibility, string? boardRole) =>
        Assert.Equal(BoardLevel.None, BoardAccess.For(teamRole, visibility, boardRole));

    [Theory]
    [InlineData(BoardLevel.None, false, false, false)]
    [InlineData(BoardLevel.NameOnly, false, false, false)]
    [InlineData(BoardLevel.Read, true, false, false)]
    [InlineData(BoardLevel.Write, true, true, false)]
    [InlineData(BoardLevel.Manage, true, true, true)]
    public void Each_level_includes_the_ones_below_it(BoardLevel level, bool read, bool write, bool manage)
    {
        Assert.Equal(read, level >= BoardLevel.Read);
        Assert.Equal(write, level >= BoardLevel.Write);
        Assert.Equal(manage, level >= BoardLevel.Manage);
    }
}
