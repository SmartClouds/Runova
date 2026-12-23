namespace Runova.Website.Core.Boards;

/// <summary>The order one person keeps their boards in. It is one order, whatever group a board is shown in.</summary>
public static class BoardOrder
{
    /// <summary>
    /// The boards named in <paramref name="wanted"/> take the places they already have among all of
    /// them, in the order they are named. The others stay where they are, so a group can be put in
    /// order without knowing the rest. Ids that are not among them are passed over.
    /// </summary>
    public static IReadOnlyList<long> Arrange(IReadOnlyList<long> all, IReadOnlyList<long> wanted)
    {
        var known = all.ToHashSet();
        var next = new Queue<long>(wanted.Where(known.Contains));
        var moving = next.ToHashSet();
        return [.. all.Select(id => moving.Contains(id) ? next.Dequeue() : id)];
    }

    /// <summary>Those with a place by that place, then the rest in the order they came.</summary>
    public static IEnumerable<T> InPlace<T>(IEnumerable<T> rows, Func<T, int?> place) => rows.OrderBy(row => place(row) ?? int.MaxValue);
}
