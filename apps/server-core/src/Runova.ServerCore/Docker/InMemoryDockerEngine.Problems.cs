using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Docker;

/// <summary>
/// Problems the DevHost shows on purpose (E09): a "newsletter" project whose sender keeps
/// crashing, so the problems feed and the Deploy AI have something to diagnose. Never part of the
/// seed the tests count on.
/// </summary>
internal sealed partial class InMemoryDockerEngine
{
    public const string CrashLoopContainer = "newsletter-sender-1";

    public InMemoryDockerEngine WithCrashLoop()
    {
        lock (_gate)
        {
            var sender = new Container(CrashLoopContainer, "shop-api:latest", "newsletter", "sender", Kind.Crashing)
            {
                Environment = [new("SMTP_URL", $"smtp://mailer:{ApiToken}@smtp.internal:587")],
                Command = ["node", "sender.js"],
                Load = 0.01,
                MemoryBase = 40L * 1024 * 1024,
            };
            Add(sender);
            sender.State = ContainerState.Restarting;
            sender.RestartCount = 37;
        }

        return this;
    }

    public const string RiskyContainer = "ops-agent-1";

    /// <summary>
    /// An "ops" agent nobody deployed from Runova that holds the Docker socket, adds NET_ADMIN and
    /// runs as root, so the Security checklist's container items (T040) have something to show
    /// beyond grafana's public port. DevHost only, like the crash loop.
    /// </summary>
    public InMemoryDockerEngine WithRiskyContainer()
    {
        lock (_gate)
        {
            var agent = new Container(RiskyContainer, "debian:13", "ops", "agent", Kind.Quiet)
            {
                Command = ["sleep", "infinity"],
                Mounts = [new("bind", "/var/run/docker.sock", true, "/var/run/docker.sock", null)],
                CapAdd = ["NET_ADMIN"],
                Load = 0.0,
                MemoryBase = 6L * 1024 * 1024,
            };
            Add(agent);
        }

        return this;
    }

    /// <summary>
    /// The container exits on its own and Docker's restart policy starts it again at once: the events
    /// one round of a crash loop gives (E30).
    /// </summary>
    public void SimulateCrash(string container, int exitCode = 1)
    {
        lock (_gate)
        {
            var found = Find(container);
            found.Exit(NowMs, exitCode);
            Raise("container", "die", found, ("exitCode", exitCode.ToString(System.Globalization.CultureInfo.InvariantCulture)));
            found.Start(NowMs);
            found.RestartCount++;
            Raise("container", "start", found);
        }
    }

    /// <summary>How many event streams are open right now.</summary>
    public int EventListeners
    {
        get
        {
            lock (_gate)
            {
                return _listeners.Count;
            }
        }
    }
}
