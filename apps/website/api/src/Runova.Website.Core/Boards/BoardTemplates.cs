namespace Runova.Website.Core.Boards;

/// <param name="About">One line on what it is for, for the people who pick one.</param>
public sealed record BoardTemplate(string Key, string About, BoardBlueprint Board);

/// <summary>The boards people can start from. Each has a few cards that say how it is meant to be used.</summary>
public static class BoardTemplates
{
    public static IReadOnlyList<BoardTemplate> All { get; } =
    [
        new("kanban", "Work that flows from an idea to done, with a limit on what is in progress.", new BoardBlueprint
        {
            Name = "Kanban",
            Background = "runova",
            Labels = [new("Bug", "red"), new("Feature", "green"), new("Chore", "gray"), new("Urgent", "orange")],
            Lists =
            [
                List("Backlog",
                    Card("Drag this card to Doing when you start on it"),
                    Card("Add what comes next here", "The most important card goes to the top.")),
                List("To do"),
                new BlueprintList { Name = "Doing", WipLimit = 3, Cards = [Card("Keep no more than three cards here", "The number by the list's name turns red when there are more. Finish one before you start another.")] },
                List("Review"),
                Done(),
            ],
        }),
        new("project", "A project with a plan, an owner for each part and a date to ship.", new BoardBlueprint
        {
            Name = "Project",
            Background = "dawn",
            Labels = [new("Design", "purple"), new("Build", "blue"), new("Marketing", "orange"), new("Blocked", "red")],
            Fields = [new("Priority", BoardFieldTypes.Select, true, [new("High", "red"), new("Medium", "yellow"), new("Low", "gray")])],
            Lists =
            [
                List("Plan",
                    Card("Write down the goal", "What is different when this is done? Who decides that it is?", 0) with
                    {
                        Checklists = [Steps("Before you start", "Name the owner", "Pick a date", "List what is not part of it")],
                    }),
                List("To do"),
                List("Doing"),
                List("Waiting on someone"),
                Done(),
            ],
        }),
        new("sprint", "Two weeks of work for a software team, with estimates.", new BoardBlueprint
        {
            Name = "Sprint",
            Background = "nebula",
            Labels = [new("Story", "green"), new("Bug", "red"), new("Tech debt", "yellow"), new("Spike", "purple")],
            Fields =
            [
                new("Points", BoardFieldTypes.Number, true, []),
                new("Pull request", BoardFieldTypes.Text, false, []),
            ],
            Lists =
            [
                List("Sprint backlog",
                    Card("As a visitor I can sign up with my email", "Say who it is for, what they can do, and why.", 0) with
                    {
                        Fields = [new(0, "3")],
                        Checklists = [Steps("Done when", "It works on a phone", "There are tests", "The docs say so")],
                    }),
                List("In progress"),
                List("In review"),
                List("Testing"),
                Done(),
            ],
        }),
        new("bugs", "Reports from users, from the first look to the fix.", new BoardBlueprint
        {
            Name = "Bug tracker",
            Background = "ember",
            Labels = [new("Crash", "red"), new("Wrong result", "orange"), new("Looks off", "yellow"), new("Slow", "purple")],
            Fields =
            [
                new("Severity", BoardFieldTypes.Select, true, [new("Critical", "red"), new("Major", "orange"), new("Minor", "gray")]),
                new("Version", BoardFieldTypes.Text, true, []),
            ],
            Lists =
            [
                List("New",
                    Card("Copy this card for each report", "**What happened**\n\n**What should have happened**\n\n**How to see it again**") with { Template = true }),
                List("Confirmed"),
                List("Fixing"),
                List("Ready to test"),
                Done("Fixed"),
                List("Will not fix"),
            ],
        }),
        new("content", "Posts, videos and newsletters on their way to a date.", new BoardBlueprint
        {
            Name = "Content calendar",
            Background = "dusk",
            Labels = [new("Blog", "blue"), new("Video", "red"), new("Newsletter", "green"), new("Social", "pink")],
            Fields = [new("Link", BoardFieldTypes.Text, false, []), new("Publish on", BoardFieldTypes.Date, true, [])],
            Lists =
            [
                List("Ideas", Card("What did a customer ask this week?", "Their question is often the best title.", 0)),
                List("Writing"),
                List("Editing"),
                List("Scheduled"),
                Done("Published"),
            ],
        }),
        new("roadmap", "What you build now, next and later, to share with anyone.", new BoardBlueprint
        {
            Name = "Roadmap",
            Background = "aurora",
            Labels = [new("New", "green"), new("Better", "blue"), new("Fixed", "gray")],
            Lists =
            [
                List("Now", Card("Share this board with a link", "Open the board's menu and choose Share. People with the link can read it and change nothing.")),
                List("Next", Card("Vote for what you want first")),
                List("Later"),
                Done("Shipped"),
            ],
        }),
        new("sales", "Deals from the first call to the signature.", new BoardBlueprint
        {
            Name = "Sales pipeline",
            Background = "runova",
            Labels = [new("Hot", "red"), new("Warm", "orange"), new("Cold", "sky")],
            Fields = [new("Value", BoardFieldTypes.Number, true, []), new("Contact", BoardFieldTypes.Text, false, [])],
            Lists =
            [
                List("Lead",
                    Card("Example company", "Who you talked to and what they need.", 1) with
                    {
                        Fields = [new(0, "5000")],
                        Checklists = [Steps("First call", "What do they use now?", "Who decides?", "When do they need it?")],
                    }),
                List("Contacted"),
                List("Offer sent"),
                List("Negotiating"),
                Done("Won"),
                List("Lost"),
            ],
        }),
        new("onboarding", "The first weeks of someone new on the team.", new BoardBlueprint
        {
            Name = "Onboarding",
            Background = "lagoon",
            Labels = [new("People", "pink"), new("Tools", "blue"), new("Reading", "green")],
            Lists =
            [
                List("Before day one", Card("Set up accounts", null, 1) with { Checklists = [Steps("Accounts", "Email", "Chat", "Runova", "Calendar")] }),
                List("First day", Card("Meet the team", "Half an hour with each person. Ask what they wish they had known.", 0)),
                List("First week", Card("Read how we work", null, 2), Card("Finish one small task")),
                List("First month", Card("Talk about how it is going")),
                Done(),
            ],
        }),
        new("event", "Everything that has to be ready on the day.", new BoardBlueprint
        {
            Name = "Event",
            Background = "plum",
            Labels = [new("Venue", "purple"), new("Speakers", "blue"), new("Catering", "orange"), new("Budget", "green")],
            Fields = [new("Cost", BoardFieldTypes.Number, true, []), new("Paid", BoardFieldTypes.Checkbox, true, [])],
            Lists =
            [
                List("To do", Card("Book the venue", null, 0) with { Checklists = [Steps("Ask about", "Number of people", "Wifi", "Getting there without a car", "Cancelling")] }, Card("Set the budget", null, 3)),
                List("Waiting for an answer"),
                List("On the day", Card("Who opens the door, and when?")),
                Done(),
            ],
        }),
        new("personal", "Your own week, one day at a time.", new BoardBlueprint
        {
            Name = "My week",
            Background = "meadow",
            Labels = [new("Work", "blue"), new("Home", "green"), new("Health", "red")],
            Lists =
            [
                List("This week", Card("Pick three things that have to happen this week")),
                List("Today"),
                List("Someday"),
                Done(),
            ],
        }),
    ];

    public static BoardTemplate? Find(string? key) => All.FirstOrDefault(t => t.Key == key);

    private static BlueprintList List(string name, params BlueprintCard[] cards) => new() { Name = name, Cards = cards };

    /// <summary>The list work ends in. A card that gets there is completed.</summary>
    private static BlueprintList Done(string name = "Done") => new() { Name = name, Color = "green", Completes = true };

    private static BlueprintCard Card(string title, string? description = null, int? label = null) =>
        new() { Title = title, Description = description, Labels = label is { } at ? [at] : [] };

    private static BlueprintChecklist Steps(string name, params string[] items) => new(name, [.. items.Select(i => new BlueprintItem(i))]);
}
