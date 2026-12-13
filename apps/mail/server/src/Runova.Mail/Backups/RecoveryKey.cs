using System.Text;

namespace Runova.Mail.Backups;

/// <summary>
/// The key backups are sealed with, as a person writes it down: 54 letters and digits nobody mixes up,
/// in nine groups. The last two are a checksum that catches every single wrong letter and every two
/// neighbours in the wrong order, so a slip is noticed before anything is downloaded.
/// </summary>
internal static class RecoveryKey
{
    public const int Size = 32;

    private const string Letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private const int DataLetters = 52;
    private const int GroupSize = 6;

    public static string Format(ReadOnlySpan<byte> key)
    {
        if (key.Length != Size)
        {
            throw new ArgumentException($"A recovery key has {Size} bytes.", nameof(key));
        }

        var symbols = new int[DataLetters + 2];
        for (var bit = 0; bit < Size * 8; bit++)
        {
            symbols[bit / 5] |= ((key[bit / 8] >> (7 - (bit % 8))) & 1) << (4 - (bit % 5));
        }

        (symbols[^2], symbols[^1]) = Checks(symbols.AsSpan(0, DataLetters));
        var text = new StringBuilder();
        for (var i = 0; i < symbols.Length; i++)
        {
            text.Append(i > 0 && i % GroupSize == 0 ? "-" : string.Empty).Append(Letters[symbols[i]]);
        }

        return text.ToString();
    }

    /// <summary>The key, or null when that is not one. Spaces, dashes and small letters do not matter.</summary>
    public static byte[]? Parse(string? text)
    {
        var symbols = (text ?? string.Empty).Where(c => c != '-' && !char.IsWhiteSpace(c)).Select(c => Letters.IndexOf(char.ToUpperInvariant(c), StringComparison.Ordinal)).ToArray();
        if (symbols.Length != DataLetters + 2 || symbols.Contains(-1) || Checks(symbols.AsSpan(0, DataLetters)) != (symbols[^2], symbols[^1]))
        {
            return null;
        }

        var key = new byte[Size];
        for (var bit = 0; bit < DataLetters * 5; bit++)
        {
            var isSet = ((symbols[bit / 5] >> (4 - (bit % 5))) & 1) == 1;
            if (bit < Size * 8)
            {
                key[bit / 8] |= (byte)((isSet ? 1 : 0) << (7 - (bit % 8)));
            }
            else if (isSet)
            {
                return null;
            }
        }

        return key;
    }

    /// <summary>
    /// Two sums over the field of 32 elements: a plain one, and one in which each place has a weight of
    /// its own (the powers of 2, which differ between neighbours).
    /// </summary>
    private static (int Plain, int Weighted) Checks(ReadOnlySpan<int> symbols)
    {
        var (plain, weighted) = (0, 0);
        foreach (var symbol in symbols)
        {
            plain ^= symbol;
            // Times 2, modulo x^5 + x^2 + 1.
            weighted = (weighted << 1) ^ ((weighted & 16) == 0 ? 0 : 0b100101) ^ symbol;
        }

        return (plain, weighted);
    }
}
