namespace Runova.Website.Core.Boards;

/// <summary>The reactions a comment can get, by name. Each client draws its own picture for one.</summary>
public static class CommentReactions
{
    public static IReadOnlyList<string> All { get; } = ["thumbs-up", "thumbs-down", "heart", "party", "laugh", "confused", "eyes", "rocket"];
}

/// <summary>What wrote a comment that no account here did.</summary>
public static class CommentSources
{
    public const string Rule = "rule";
    public const string Import = "import";
}

/// <summary>How one card relates to another.</summary>
public static class CardRelationKinds
{
    public const string Relates = "relates";
    public const string Blocks = "blocks";

    /// <summary>How the other side of <see cref="Blocks"/> reads. It is never stored or asked for.</summary>
    public const string BlockedBy = "blocked-by";

    public static IReadOnlyList<string> All { get; } = [Relates, Blocks];
}

/// <summary>How often emails about boards go out.</summary>
public static class BoardEmailFrequencies
{
    public const string Off = "off";
    public const string Hourly = "hourly";
    public const string Instant = "instant";

    public static IReadOnlyList<string> All { get; } = [Off, Hourly, Instant];
}
