using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class CsvTests
{
    [Fact]
    public void Cells_are_quoted_only_when_they_have_to_be() =>
        Assert.Equal("a,\"b, c\",\"say \"\"hi\"\"\",\"two\nlines\",\r\n", Csv.Row(["a", "b, c", "say \"hi\"", "two\nlines", null]));

    [Theory]
    [InlineData("=HYPERLINK(\"http://x\",\"y\")")]
    [InlineData("+1+1")]
    [InlineData("-1+1")]
    [InlineData("@SUM(A1)")]
    [InlineData("\t=1")]
    [InlineData("\r=1")]
    [InlineData("  =1+1")]
    public void A_cell_a_spreadsheet_would_run_is_text(string cell) =>
        Assert.Contains("'" + cell.Replace("\"", "\"\"", StringComparison.Ordinal), Csv.Row([cell]), StringComparison.Ordinal);

    [Theory]
    [InlineData("-12.5")]
    [InlineData("-3")]
    public void A_negative_number_stays_a_number(string cell) => Assert.Equal(cell + "\r\n", Csv.Row([cell]));
}
