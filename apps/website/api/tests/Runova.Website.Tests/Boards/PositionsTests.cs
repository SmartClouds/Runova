using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class PositionsTests
{
    private sealed class Row(long id, double position) : IPlaced
    {
        public long Id { get; } = id;

        public double Position { get; set; } = position;
    }

    private static List<Row> Rows(params double[] positions) => [.. positions.Select((p, i) => new Row(i + 1, p))];

    private static long[] OrderOf(IEnumerable<Row> rows, Row added) =>
        [.. rows.Append(added).OrderBy(r => r.Position).Select(r => r.Id)];

    [Fact]
    public void The_first_row_gets_a_position_with_room_on_both_sides()
    {
        var row = new Row(9, 0);

        var moved = Positions.Place(row, [], Place.Bottom);

        Assert.True(row.Position > 0);
        Assert.Empty(moved);
    }

    [Fact]
    public void A_row_goes_to_the_top_the_bottom_or_after_another()
    {
        var rows = Rows(100, 200, 300);

        var top = new Row(9, 0);
        Positions.Place(top, rows, Place.Top);
        Assert.Equal([9, 1, 2, 3], OrderOf(rows, top));

        var bottom = new Row(9, 0);
        Positions.Place(bottom, rows, Place.Bottom);
        Assert.Equal([1, 2, 3, 9], OrderOf(rows, bottom));

        var after = new Row(9, 0);
        Positions.Place(after, rows, Place.After(2));
        Assert.Equal([1, 2, 9, 3], OrderOf(rows, after));
    }

    [Fact]
    public void After_the_last_row_is_the_bottom_and_after_a_row_that_is_gone_too()
    {
        var rows = Rows(100, 200);

        var last = new Row(9, 0);
        Positions.Place(last, rows, Place.After(2));
        Assert.Equal([1, 2, 9], OrderOf(rows, last));

        var gone = new Row(9, 0);
        Positions.Place(gone, rows, Place.After(77));
        Assert.Equal([1, 2, 9], OrderOf(rows, gone));
    }

    [Fact]
    public void A_row_already_in_the_list_is_not_its_own_neighbour()
    {
        var rows = Rows(100, 200, 300);
        var first = rows[0];

        Positions.Place(first, rows, Place.After(2));

        Assert.Equal([2, 1, 3], rows.OrderBy(r => r.Position).Select(r => r.Id));
    }

    [Fact]
    public void Rows_that_sit_too_close_are_spread_out_and_named()
    {
        var rows = Rows(1, 1 + 1e-9, 5);
        var row = new Row(9, 0);

        var moved = Positions.Place(row, rows, Place.After(1));

        Assert.Equal([1, 9, 2, 3], OrderOf(rows, row));
        Assert.NotEmpty(moved);
        Assert.DoesNotContain(row, moved);
    }

    [Fact]
    public void A_thousand_drops_into_the_same_gap_keep_the_order()
    {
        var rows = Rows(100, 200);
        for (var i = 0; i < 1000; i++)
        {
            var row = new Row(1000 + i, 0);
            Positions.Place(row, rows, Place.After(1));
            rows.Add(row);
        }

        var order = rows.OrderBy(r => r.Position).Select(r => r.Id).ToList();

        Assert.Equal(1, order[0]);
        Assert.Equal(2, order[^1]);
        Assert.Equal(Enumerable.Range(0, 1000).Select(i => 1999L - i), order[1..^1]);
        Assert.Equal(rows.Count, rows.Select(r => r.Position).Distinct().Count());
    }

    [Fact]
    public void Spreading_keeps_the_given_order()
    {
        var rows = Rows(300, 100, 200);

        Positions.Spread(rows);

        Assert.Equal([1, 2, 3], rows.OrderBy(r => r.Position).Select(r => r.Id));
    }
}
