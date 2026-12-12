using Runova.Website.Core.Boards;

namespace Runova.Website.Data.Boards;

/// <summary>Something a board does by itself (E140): what sets it off, which cards it is for, and what it does.</summary>
public class BoardRule
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    /// <summary>Also what a button says.</summary>
    public string Name { get; set; } = "";

    public bool Enabled { get; set; }

    /// <summary>The type of the trigger again, for the queries that look for one: one of <see cref="RuleTriggers"/>.</summary>
    public string Trigger { get; set; } = "";

    /// <summary>Never changed in place: a new one takes its place.</summary>
    public RuleDefinition Definition { get; set; } = null!;

    public long? CreatedBy { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>When a rule on a schedule runs next, or null for the others and for one that is off.</summary>
    public DateTimeOffset? NextRunAt { get; set; }

    /// <summary>For a rule around due dates, how many minutes after one it runs: before it when negative.</summary>
    public int? AroundDue { get; set; }

    /// <summary>Up to when a rule around due dates has looked. A card is for it once, when its time falls after this.</summary>
    public DateTimeOffset? CheckedAt { get; set; }

    public DateTimeOffset? LastRunAt { get; set; }

    public int RunCount { get; set; }
}

/// <summary>That a rule ran, kept for a while so people can see what it did.</summary>
public class BoardRuleRun
{
    public long Id { get; set; }

    public long RuleId { get; set; }

    /// <summary>The card it ran for, or null for a rule with no card of its own. Kept when the card is deleted.</summary>
    public long? CardId { get; set; }

    /// <summary>The card's title then.</summary>
    public string? CardTitle { get; set; }

    /// <summary>How many cards it did something to.</summary>
    public int Cards { get; set; }

    /// <summary>What stopped it, or null when it did everything.</summary>
    public string? Problem { get; set; }

    /// <summary>Whoever set it off, or null for a clock.</summary>
    public long? ActorId { get; set; }

    public DateTimeOffset At { get; set; }
}

/// <summary>The link that lets anyone read a board. No row means there is none.</summary>
public class BoardShare
{
    public long BoardId { get; set; }

    /// <summary>The SHA-256 of the token in the link: how a visitor's link is found.</summary>
    public byte[] TokenHash { get; set; } = [];

    /// <summary>The token encrypted, to show the link to the board's admins again.</summary>
    public string ProtectedToken { get; set; } = "";

    public long? CreatedBy { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}
