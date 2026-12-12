using System.Diagnostics.CodeAnalysis;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.Unicode;

namespace Runova.Website.Core.Boards;

/// <summary>Reads a board out of a file: an export of a Runova board or of a Trello one. Writes the first kind too.</summary>
public static class BoardImport
{
    /// <summary>What a Runova export says it is, so it is never mistaken for another program's file.</summary>
    public const string Format = "runova-board";

    public const int Version = 1;

    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        NewLine = "\n",
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
    };

    public static byte[] Write(BoardBlueprint board)
    {
        var file = new JsonObject { ["format"] = Format, ["version"] = Version };
        foreach (var (name, value) in JsonSerializer.SerializeToNode(board, _json)!.AsObject())
        {
            file[name] = value?.DeepClone();
        }

        return JsonSerializer.SerializeToUtf8Bytes(file, _json);
    }

    /// <summary>False when the file is neither kind, or is broken.</summary>
    /// <param name="board">Cleaned, so it fits in a board.</param>
    /// <param name="notes">What did not come along, for whoever imports it.</param>
    public static bool TryRead(ReadOnlyMemory<byte> file, [NotNullWhen(true)] out BoardBlueprint? board, out IReadOnlyList<string> notes)
    {
        board = null;
        notes = [];
        try
        {
            using var json = JsonDocument.Parse(file);
            var root = json.RootElement;
            var given = new List<string>();
            var read = IsRunova(root) ? root.Deserialize<BoardBlueprint>(_json) : TrelloExport.Read(root, given);
            if (read is null)
            {
                return false;
            }

            board = BoardBlueprints.Clean(read, out var left);
            notes = [.. given, .. left];
            return true;
        }

        // The second is how text with half a character in it fails to be read.
        catch (Exception e) when (e is JsonException or InvalidOperationException)
        {
            return false;
        }
    }

    private static bool IsRunova(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object
        && root.TryGetProperty("format", out var format) && format.ValueEquals(Format)
        && root.TryGetProperty("version", out var version) && version.TryGetInt32(out var number)
        && number == Version;
}
