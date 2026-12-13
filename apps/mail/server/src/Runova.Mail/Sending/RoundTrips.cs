using System.Collections.Concurrent;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>Test messages that are on their way out through a provider and back in through Cloudflare.</summary>
internal sealed class RoundTripWatch
{
    private const string Prefix = "runova-check-";

    private readonly ConcurrentDictionary<string, TaskCompletionSource> _waiting = new(StringComparer.Ordinal);

    /// <summary>An address nobody has, and what happens when mail comes for it.</summary>
    public (string Address, Task Back) Expect(string domain)
    {
        var address = $"{Prefix}{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12))}@{domain}";
        var back = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _waiting[address] = back;
        return (address, back.Task);
    }

    public void Forget(string address) => _waiting.TryRemove(address, out _);

    /// <summary>True for a test message that was waited for. It goes into no mailbox.</summary>
    public bool Arrived(string address)
    {
        if (!address.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase) || !_waiting.TryRemove(address.ToLowerInvariant(), out var back))
        {
            return false;
        }

        back.SetResult();
        return true;
    }
}

/// <summary>Sends a message all the way round: out through the provider, over the internet, and back in.</summary>
internal sealed class RoundTrip(MailDbContext db, SendingAccounts accounts, RoundTripWatch watch, TimeProvider time)
{
    /// <summary>Cloudflare ends a request that takes 100 seconds.</summary>
    private static readonly TimeSpan _longest = TimeSpan.FromSeconds(75);

    /// <returns>Null when the server does not have the domain.</returns>
    public async Task<CheckDto?> RunAsync(Guid domainId, CancellationToken cancellationToken)
    {
        if (await db.Domains.AsNoTracking().Where(d => d.Id == domainId).Select(d => d.Name).SingleOrDefaultAsync(cancellationToken) is not { } domain)
        {
            return null;
        }

        if (await accounts.ForAsync(domain, mustBeReady: true, cancellationToken) is not var (_, provider))
        {
            return new CheckDto("roundTrip", domain, MailDoctor.Failed, "The domain can not send yet.", false);
        }

        var (address, back) = watch.Expect(domain);
        try
        {
            var sendId = Guid.CreateVersion7();
            var started = time.GetUtcNow();
            await provider.SendAsync(
                OutgoingMessage.Make(new OutgoingDraft(
                    sendId, new Person("Runova Mail", "runova-check@" + domain), new Recipients([new Person(null, address)], [], [], []),
                    "Runova Mail test", "<p>This message only tests the way mail takes. Nobody gets it.</p>", $"{sendId:N}@{domain}", null, [], started, [])),
                sendId, cancellationToken);
            await back.WaitAsync(_longest, time, cancellationToken);
            var seconds = Math.Max(1, (int)Math.Round((time.GetUtcNow() - started).TotalSeconds));
            return new CheckDto("roundTrip", domain, MailDoctor.Ok, $"A test message went out through {provider.Name} and came back in {seconds} seconds.", false);
        }
        catch (TimeoutException)
        {
            return new CheckDto(
                "roundTrip", domain, MailDoctor.Failed,
                $"{provider.Name} took the test message, and it did not come back in {_longest.TotalSeconds} seconds. Some providers hold the first messages of a new domain. Try again in a few minutes.", false);
        }
        catch (ProviderException error)
        {
            return new CheckDto("roundTrip", domain, MailDoctor.Failed, error.Message, false);
        }
        finally
        {
            watch.Forget(address);
        }
    }
}
