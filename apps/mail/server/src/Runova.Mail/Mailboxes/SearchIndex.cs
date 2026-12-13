using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Mailboxes;

/// <summary>
/// The full text index: SQLite's FTS5 without a copy of the text, so it finds messages and can not
/// give one back. A trigger takes a message out when its row goes, whichever way it goes.
/// </summary>
internal static class SearchIndex
{
    /// <summary>Run by the migration. Constant text with no value in it.</summary>
    public const string Create = """
        CREATE VIRTUAL TABLE MessageSearch USING fts5(
            subject, sender, recipients, body, files,
            content='', contentless_delete=1, tokenize="unicode61 remove_diacritics 2");
        CREATE TRIGGER MessageSearch_Delete AFTER DELETE ON Messages
        BEGIN
            DELETE FROM MessageSearch WHERE rowid = old.Seq;
        END;
        """;

    public const string Drop = """
        DROP TRIGGER MessageSearch_Delete;
        DROP TABLE MessageSearch;
        """;

    /// <summary>Past this much a body adds size and no finds.</summary>
    private const int MaxBody = 200_000;

    public static Task AddAsync(MailDbContext db, long seq, ReadMessage message, CancellationToken cancellationToken)
    {
        static string Names(IEnumerable<Person> people) => string.Join(' ', people.Select(person => $"{person.Name} {person.Address}"));
        var sender = Names([message.From]);
        var recipients = Names(message.To.Concat(message.Cc).Concat(message.Bcc));
        var body = message.Text is { Length: > MaxBody } text ? text[..MaxBody] : message.Text ?? string.Empty;
        var files = string.Join(' ', message.Attachments.Where(file => !file.Inline).Select(file => file.FileName));
        return db.Database.ExecuteSqlAsync(
            $"INSERT INTO MessageSearch(rowid, subject, sender, recipients, body, files) VALUES ({seq}, {message.Subject}, {sender}, {recipients}, {body}, {files})",
            cancellationToken);
    }

    /// <summary>The messages a match expression from <see cref="SearchQuery"/> finds, as part of a bigger query.</summary>
    public static IQueryable<long> Find(MailDbContext db, string match) =>
        db.Database.SqlQuery<long>($"SELECT rowid AS Value FROM MessageSearch WHERE MessageSearch MATCH {match}");
}
