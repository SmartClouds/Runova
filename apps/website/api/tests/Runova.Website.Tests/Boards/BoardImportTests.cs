using System.Text;
using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class BoardImportTests
{
    /// <summary>The parts of a Trello export the reader uses, as Trello writes them.</summary>
    public const string Trello = """
        {
          "name": "Launch", "desc": "Everything for June", "prefs": { "background": "blue", "backgroundColor": "#0079BF" },
          "lists": [
            { "id": "l2", "name": "Doing", "closed": false, "pos": 200, "softLimit": 3 },
            { "id": "l1", "name": "To do", "closed": false, "pos": 100 },
            { "id": "l3", "name": "Old", "closed": true, "pos": 300 }
          ],
          "labels": [
            { "id": "b1", "name": "Urgent", "color": "red_dark" },
            { "id": "b2", "name": "", "color": null }
          ],
          "members": [ { "id": "m1", "fullName": "Mia Member", "username": "mia" } ],
          "customFields": [
            { "id": "f1", "name": "Estimate", "type": "number", "pos": 1, "display": { "cardFront": true } },
            { "id": "f2", "name": "Size", "type": "list", "pos": 2, "options": [
              { "id": "o1", "value": { "text": "Small" }, "color": "green", "pos": 1 },
              { "id": "o2", "value": { "text": "Large" }, "color": "none", "pos": 2 } ] },
            { "id": "f3", "name": "Signed", "type": "checkbox", "pos": 3 },
            { "id": "f4", "name": "Ships", "type": "date", "pos": 4 }
          ],
          "checklists": [
            { "id": "c1", "idCard": "k1", "name": "Steps", "pos": 2, "checkItems": [
              { "name": "Second", "state": "incomplete", "pos": 20, "due": "2026-12-20T10:00:00.000Z", "idMember": "m1" },
              { "name": "First", "state": "complete", "pos": 10 } ] }
          ],
          "cards": [
            { "id": "k1", "idList": "l1", "name": "Press kit", "desc": "With **pictures**", "closed": false, "pos": 2,
              "due": "2026-12-24T10:00:00.000Z", "start": "2026-12-20T10:00:00.000Z", "dueComplete": true, "dueReminder": 60,
              "idLabels": ["b1", "gone"], "idMembers": ["m1", "gone"], "cover": { "color": "purple" }, "address": "Main St 1",
              "attachments": [
                { "name": "brief.pdf", "url": "https://trello.com/1/cards/k1/attachments/a/download/brief.pdf", "isUpload": true },
                { "name": "Bad", "url": "javascript:alert(1)", "isUpload": false } ],
              "customFieldItems": [
                { "idCustomField": "f1", "value": { "number": "5" } },
                { "idCustomField": "f2", "idValue": "o2", "value": null },
                { "idCustomField": "f3", "value": { "checked": "true" } },
                { "idCustomField": "f4", "value": { "date": "2026-12-31T12:00:00.000Z" } } ] },
            { "id": "k2", "idList": "l1", "name": "First one", "desc": "", "closed": true, "pos": 1, "isTemplate": true },
            { "id": "k3", "idList": "nowhere", "name": "Lost", "pos": 1 }
          ],
          "actions": [
            { "type": "commentCard", "date": "2026-12-02T10:00:00.000Z", "data": { "text": "Later", "card": { "id": "k1" } }, "memberCreator": { "fullName": "Mia Member" } },
            { "type": "commentCard", "date": "2026-12-01T10:00:00.000Z", "data": { "text": "Earlier", "card": { "id": "k1" } }, "memberCreator": { "fullName": "Gone Person" } },
            { "type": "updateCard", "data": { "card": { "id": "k1" } } }
          ]
        }
        """;

    private static BoardBlueprint Read(string json, out IReadOnlyList<string> notes)
    {
        Assert.True(BoardImport.TryRead(Encoding.UTF8.GetBytes(json), out var board, out notes));
        return board;
    }

    [Fact]
    public void A_trello_export_comes_along_in_its_order()
    {
        var board = Read(Trello, out var notes);

        Assert.Equal(("Launch", "Everything for June", "ocean"), (board.Name, board.Description, board.Background));
        Assert.Equal(["To do", "Doing", "Old"], board.Lists.Select(l => l.Name));
        Assert.Equal([false, false, true], board.Lists.Select(l => l.Archived));
        Assert.Equal(3, board.Lists[1].WipLimit);
        Assert.Equal([("Urgent", "red"), ("", "gray")], board.Labels.Select(l => (l.Name, l.Color)));
        Assert.Equal(["First one", "Press kit"], board.Lists[0].Cards.Select(c => c.Title));
        Assert.True(board.Lists[0].Cards[0] is { Archived: true, Template: true, Description: null });
        Assert.Contains(notes, n => n.Contains("1 card", StringComparison.Ordinal));
        Assert.Contains(notes, n => n.Contains("Trello", StringComparison.Ordinal));
    }

    [Fact]
    public void A_trello_card_keeps_what_is_on_it()
    {
        var board = Read(Trello, out _);
        var card = board.Lists[0].Cards[1];

        Assert.Equal("With **pictures**", card.Description);
        Assert.True(card.Completed);
        Assert.Equal(new DateTimeOffset(2026, 12, 24, 10, 0, 0, TimeSpan.Zero), card.DueAt);
        Assert.Equal(60, card.RemindMinutes);
        Assert.Equal("purple", card.CoverColor);
        Assert.Equal("Main St 1", card.Location);
        Assert.Equal([0], card.Labels);
        Assert.Equal(["Mia Member"], card.Members);
        Assert.Equal(["number", "select", "checkbox", "date"], board.Fields.Select(f => f.Type));
        Assert.Equal([(0, "5"), (1, "Large"), (2, "true"), (3, "2026-12-31")], card.Fields.Select(f => (f.Field, f.Value)));
        var steps = Assert.Single(card.Checklists);
        Assert.Equal([("First", true), ("Second", false)], steps.Items.Select(i => (i.Text, i.Done)));
        Assert.Equal("Mia Member", steps.Items[1].Assignee);
        Assert.Equal("brief.pdf", Assert.Single(card.Links).Name);
        Assert.Equal([("Gone Person", "Earlier"), ("Mia Member", "Later")], card.Comments.Select(c => (c.Author, c.Text)));
    }

    [Fact]
    public void An_export_read_again_is_the_same_board()
    {
        var board = Read(Trello, out _);

        var again = Read(Encoding.UTF8.GetString(BoardImport.Write(board)), out var notes);

        Assert.Equivalent(board, again, strict: true);
        Assert.Empty(notes);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("""{"name":"x","lists":{},"cards":[]}""")]
    [InlineData("""{"format":"runova-board","version":99,"name":"x"}""")]
    [InlineData("""{"format":"runova-board","version":1,"name":"x","lists":"many"}""")]
    [InlineData("""{"format":"runova-board","version":1,"name":"\ud800"}""")]
    [InlineData("""{"name":"\ud800","lists":[],"cards":[]}""")]
    public void What_is_not_an_export_is_refused(string json) =>
        Assert.False(BoardImport.TryRead(Encoding.UTF8.GetBytes(json), out _, out _));

    [Fact]
    public void Wrong_types_and_missing_parts_never_break_the_reader()
    {
        var board = Read("""
            {"name":5,"lists":[{"id":"a","name":"L"},null,7,{"id":{}}],"cards":[{"idList":"a"},{"idList":"a","name":["x"],"pos":"top","due":"soon","idLabels":"b","attachments":{},"customFieldItems":[{}]},null],
             "labels":[null,{"id":"b","name":7}],"checklists":[{"idCard":"z"}],"actions":[{"type":"commentCard"}],"customFields":[{"id":"f"}]}
            """, out _);

        Assert.Equal("Imported board", board.Name);
        Assert.All(board.Lists.SelectMany(l => l.Cards), c => Assert.Equal("Untitled", c.Title));
    }

    [Fact]
    public void A_hostile_file_is_cut_to_what_a_board_holds()
    {
        var json = $$"""
            {"format":"runova-board","version":1,"name":"{{new string('n', 400)}}\u0000","background":"javascript:x",
             "labels":[{"name":"a","color":"<b>"},null],"fields":[{"name":"","type":"script"},{"name":"Ok","type":"number"}],
             "lists":[{"name":"","color":"x","wipLimit":-5,"cards":[
               {"title":"{{new string('t', 900)}}","coverColor":"url(x)","labels":[0,0,9,-1],"fields":[{"field":1,"value":"NaN"},{"field":9,"value":"1"}],
                "links":[{"name":"x","url":"javascript:alert(1)"}],"comments":[{"author":null,"text":""}],"checklists":[null,{"name":null,"items":[null,{"text":" "}]}],
                "startAt":"2027-01-02T00:00:00Z","dueAt":"2027-01-01T00:00:00Z","remindMinutes":-4},null]},null]}
            """;

        var board = Read(json, out var notes);

        Assert.Equal(BoardLimits.BoardName, board.Name.Length);
        Assert.Equal(BoardColors.DefaultBackground, board.Background);
        Assert.Equal("gray", Assert.Single(board.Labels).Color);
        Assert.Equal("Ok", Assert.Single(board.Fields).Name);
        var list = Assert.Single(board.Lists);
        Assert.Equal(("Untitled", null, null), (list.Name, list.Color, list.WipLimit));
        var card = Assert.Single(list.Cards);
        Assert.Equal(BoardLimits.CardTitle, card.Title.Length);
        Assert.Equal([0], card.Labels);
        Assert.Empty(card.Fields);
        Assert.Empty(card.Links);
        Assert.Empty(card.Comments);
        Assert.Null(card.StartAt);
        Assert.Null(card.RemindMinutes);
        Assert.Null(card.CoverColor);
        Assert.Empty(Assert.Single(card.Checklists).Items);
        Assert.NotNull(notes);
    }

    [Theory]
    [InlineData("green", "runova")]
    [InlineData("blue", "ocean")]
    [InlineData("rainbow", "runova")]
    public void A_Trello_color_becomes_the_nearest_one_here(string trello, string background)
    {
        var board = Read($$"""{"name":"x","prefs":{"background":"{{trello}}"},"lists":[],"cards":[]}""", out _);

        Assert.Equal(background, board.Background);
    }

    [Fact]
    public void Too_many_rows_are_left_out_and_said_so()
    {
        var lists = string.Join(',', Enumerable.Range(0, BoardLimits.ListsPerBoard + 2).Select(i => $$"""{"name":"L{{i}}","cards":[]}"""));

        var board = Read($$"""{"format":"runova-board","version":1,"name":"x","lists":[{{lists}}]}""", out var notes);

        Assert.Equal(BoardLimits.ListsPerBoard, board.Lists.Count);
        Assert.Contains("2 lists", Assert.Single(notes), StringComparison.Ordinal);
    }
}
