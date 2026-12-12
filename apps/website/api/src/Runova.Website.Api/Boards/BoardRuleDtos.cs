using Runova.Website.Core.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>A rule. <c>Problem</c> says what it names that is gone, and then it does nothing until it is fixed.</summary>
public sealed record BoardRuleDto(
    long Id,
    long BoardId,
    string Name,
    bool Enabled,
    RulePart Trigger,
    IReadOnlyList<RulePart> Conditions,
    IReadOnlyList<RulePart> Actions,
    long? CreatedBy,
    string? CreatedByName,
    DateTimeOffset CreatedAt,
    DateTimeOffset? NextRunAt,
    DateTimeOffset? LastRunAt,
    int RunCount,
    string? Problem);

public sealed record BoardRuleListDto(IReadOnlyList<BoardRuleDto> Items);

/// <summary>A rule people set off themselves. <c>Trigger</c> is <c>card-button</c> or <c>board-button</c>.</summary>
public sealed record BoardButtonDto(long Id, string Name, string Trigger, string? Color);

public sealed record BoardRuleRunDto(
    long Id, long RuleId, long? CardId, string? CardTitle, int Cards, string? Problem, long? ActorId, string? ActorName, DateTimeOffset At);

public sealed record BoardRuleRequest(
    string? Name, bool? Enabled, RulePart? Trigger, IReadOnlyList<RulePart>? Conditions, IReadOnlyList<RulePart>? Actions);

/// <summary>The fields a rule's merge patch may hold. Conditions and actions are replaced as a whole.</summary>
public sealed record BoardRulePatch(
    string? Name, bool? Enabled, RulePart? Trigger, IReadOnlyList<RulePart>? Conditions, IReadOnlyList<RulePart>? Actions);

public sealed record BoardRuleRunRequest(long? CardId);
