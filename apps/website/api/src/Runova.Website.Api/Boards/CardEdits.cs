using Microsoft.AspNetCore.Http.HttpResults;
using Runova.Website.Api.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// What a change to a card came to: a value, the fields at fault, or a problem. For a change with
/// nothing to answer the value says whether anything changed.
/// </summary>
internal readonly record struct CardOutcome<T>(T? Value, Dictionary<string, string[]>? Errors, ProblemHttpResult? Problem)
{
    public bool Failed => Errors is not null || Problem is not null;

    public bool Changed => !Failed && Value is not false;

    public static implicit operator CardOutcome<T>(T value) => new(value, null, null);

    public static implicit operator CardOutcome<T>(Dictionary<string, string[]> errors) => new(default, errors, null);

    public static implicit operator CardOutcome<T>(ProblemHttpResult problem) => new(default, null, problem);

    public Results<Ok<T>, ValidationProblem, ProblemHttpResult> Ok() =>
        Problem is not null ? Problem : Errors is not null ? ApiProblems.Invalid(Errors) : TypedResults.Ok(Value);

    public Results<Created<T>, ValidationProblem, ProblemHttpResult> Created(string? location = null) =>
        Problem is not null ? Problem : Errors is not null ? ApiProblems.Invalid(Errors) : TypedResults.Created(location, Value);

    public Results<NoContent, ValidationProblem, ProblemHttpResult> NoContent() =>
        Problem is not null ? Problem : Errors is not null ? ApiProblems.Invalid(Errors) : TypedResults.NoContent();

    /// <summary>For a change that has no fields to get wrong.</summary>
    public Results<NoContent, ProblemHttpResult> Done() => Problem is not null ? Problem : TypedResults.NoContent();
}

/// <summary>
/// Changes something that belongs to a card: opens the change on the card's board, runs it, and
/// stamps the card so every client with the board or the card open hears of it.
/// </summary>
internal sealed class CardEdits(AppDbContext db, BoardWrites writes)
{
    /// <param name="cardId">The card, or null when what the caller named is not there.</param>
    public async Task<CardOutcome<T>> RunAsync<T>(
        HttpContext http, long? cardId, string missing, Func<BoardWrite, Card, Task<CardOutcome<T>>> change)
    {
        if (cardId is not { } id)
        {
            return BoardProblems.No(missing);
        }

        var (write, card, problem) = await CardEndpoints.BeginAsync(id, http, db, writes);
        if (write is null || card is null)
        {
            return problem!;
        }

        await using var _ = write;
        var outcome = await change(write, card);
        if (outcome.Changed)
        {
            card.UpdatedAt = write.Now;
            write.Stamp(card);
            await write.CommitAsync();
        }

        return outcome;
    }
}
