using Runova.Mail;
using Runova.Mail.Backups;
using Runova.Mail.Cli;
using Runova.Mail.Hosting;
using Runova.Mail.Messages;

if (args is [HtmlReader.Command])
{
    return HtmlReader.Serve(Console.OpenStandardInput(), Console.OpenStandardOutput());
}

if (await MailCommands.RunAsync(args, Console.In, Console.Out, Console.Error) is { } exitCode)
{
    return exitCode;
}

await using var app = MailApplication.Build(args);
// A backup that was made ready takes the server's place now, before anything opens the database.
Restores.TakeOver(app.Services.GetRequiredService<MailPaths>().DataDirectory);
await app.RunAsync();
return 0;

/// <summary>The entry point type, public so the test factory can boot the real host.</summary>
public partial class Program;
