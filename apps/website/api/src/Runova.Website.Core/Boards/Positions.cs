namespace Runova.Website.Core.Boards;

/// <summary>A row that has a place among others: a list on a board, a card in a list, a label.</summary>
public interface IPlaced
{
    long Id { get; }

    double Position { get; set; }
}

/// <summary>Where a client asks for a row to go.</summary>
public readonly record struct Place(bool AtTop, long? AfterId)
{
    public static Place Top => new(true, null);

    public static Place Bottom => new(false, null);

    public static Place After(long id) => new(false, id);
}

/// <summary>
/// Order by a number per row, so moving a row changes that row only. When two neighbours get too
/// close for a number between them, the whole list is spread out again.
/// </summary>
public static class Positions
{
    public const double Step = 65536;

    /// <summary>The least room between two neighbours. Far above what a double can not tell apart.</summary>
    public const double MinGap = 1.0 / 1024;

    /// <summary>
    /// Gives <paramref name="row"/> its position among <paramref name="others"/> (which may hold
    /// the row itself). After a row that is no longer there means the bottom. Returns the other
    /// rows that had to move too, which is none of them nearly always.
    /// </summary>
    public static IReadOnlyList<T> Place<T>(T row, IReadOnlyCollection<T> others, Place place)
        where T : class, IPlaced
    {
        var ordered = others.Where(o => !ReferenceEquals(o, row) && (row.Id == 0 || o.Id != row.Id))
            .OrderBy(o => o.Position).ThenBy(o => o.Id).ToList();
        var index = place.AtTop ? 0 : ordered.Count;
        if (place.AfterId is { } afterId && ordered.FindIndex(o => o.Id == afterId) is >= 0 and var after)
        {
            index = after + 1;
        }

        var before = index > 0 ? ordered[index - 1].Position : (double?)null;
        var next = index < ordered.Count ? ordered[index].Position : (double?)null;
        var position = (before, next) switch
        {
            (null, null) => Step,
            (null, { } n) => n / 2,
            ({ } b, null) => b + Step,
            ({ } b, { } n) => b + ((n - b) / 2),
        };

        if (position - (before ?? 0) >= MinGap && (next is null || next - position >= MinGap))
        {
            row.Position = position;
            return [];
        }

        ordered.Insert(index, row);
        var old = ordered.ConvertAll(o => o.Position);
        Spread(ordered);
        return [.. ordered.Where((o, i) => !ReferenceEquals(o, row) && !o.Position.Equals(old[i]))];
    }

    /// <summary>Gives rows even positions in the order they come in.</summary>
    public static void Spread<T>(IEnumerable<T> rows)
        where T : class, IPlaced
    {
        var position = 0.0;
        foreach (var row in rows)
        {
            row.Position = position += Step;
        }
    }
}
