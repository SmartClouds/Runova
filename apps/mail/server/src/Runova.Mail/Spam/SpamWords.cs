using Runova.Mail.Messages;

namespace Runova.Mail.Spam;

/// <summary>How often a person marked messages as spam and as not, and the same for each word asked about.</summary>
internal sealed record WordCounts(int Spam, int Ham, IReadOnlyDictionary<long, (int Spam, int Ham)> Words)
{
    public static readonly WordCounts Empty = new(0, 0, new Dictionary<long, (int, int)>());
}

/// <summary>
/// The words of a message as numbers. The database keeps counts per number, so what somebody's mail
/// is about can not be read out of it at a glance.
/// </summary>
internal static class SpamWords
{
    public const int MaxWords = 2_000;

    private const int MinLength = 3;
    private const int MaxLength = 24;

    public static IReadOnlySet<long> Of(ReadMessage message) => Of(message.Subject, message.Text);

    public static IReadOnlySet<long> Of(string subject, string? text)
    {
        var words = new HashSet<long>();
        Add(words, subject);
        Add(words, text ?? string.Empty);
        return words;
    }

    private static void Add(HashSet<long> words, string text)
    {
        var start = 0;
        for (var i = 0; i <= text.Length && words.Count < MaxWords; i++)
        {
            if (i < text.Length && char.IsLetterOrDigit(text[i]))
            {
                continue;
            }

            if (i - start is >= MinLength and <= MaxLength)
            {
                words.Add(Hash(text.AsSpan(start, i - start)));
            }

            start = i + 1;
        }
    }

    /// <summary>FNV-1a over the lower case letters. It is stored, so it must stay the same.</summary>
    private static long Hash(ReadOnlySpan<char> word)
    {
        var hash = 14695981039346656037UL;
        foreach (var letter in word)
        {
            hash = (hash ^ char.ToLowerInvariant(letter)) * 1099511628211UL;
        }

        return unchecked((long)hash);
    }
}
