using System.Globalization;
using System.Net;
using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Platform;
using Runova.ServerCore.SystemTests.Nginx;

namespace Runova.ServerCore.SystemTests.Firewall;

/// <summary>
/// The SSH guard (T031) end to end on real servers: a client guesses root's password over real
/// SSH, the core's own <see cref="SshLogReader"/> reads sshd's journal and its
/// <see cref="SshGuessDetector"/> flags the client, then the real ufw or firewalld backend blocks
/// it with <see cref="FirewallGuardRules"/>. The main risk is where the deny lands: a deny placed
/// after the firewall's SSH allow blocks nothing. So the test turns the firewall on with SSH allowed
/// first, and then checks that the client's TCP connections to port 22 stop while another client's
/// still get through. Taking the block out again uses the same remove steps the expiry sweep runs
/// (<see cref="IFirewallBackend.GuardSteps"/> with add false). It calls them on the backend directly
/// rather than through <see cref="SshBlocks.SweepAsync"/>, which would also need the core's database,
/// audit log and firewall manager.
/// </summary>
/// <remarks>
/// Every command the core would run on the server runs in the server container through docker
/// exec, one argument per argument, never through a shell, so the backends build exactly the argv
/// they build on a real server.
/// </remarks>
public sealed class SshGuardSystemTests
{
    /// <summary>The client image: any test server will do, it only needs ssh and bash.</summary>
    private const string ClientImage = "runova-test-server:debian-13";

    private const int SshPort = 22;

    /// <summary>
    /// Two logins of three wrong passwords each. OpenSSH 10 on Debian 13 penalizes a source for
    /// failed logins (PerSourcePenalties) and starts refusing it after a few, so the detector's
    /// threshold is lowered to what two logins make rather than making ten guesses.
    /// </summary>
    private const int Logins = 2;

    private const int PromptsPerLogin = 3;

    private static readonly TimeSpan _minute = TimeSpan.FromMinutes(1);

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData("debian-13-ufw")]
    [InlineData("rocky-9-firewalld")]
    public async Task A_guessing_client_is_found_in_the_journal_blocked_from_ssh_and_let_back_in(string server)
    {
        DockerCli.RequireAvailable();
        var image = $"runova-test-server:{server}";
        await EnsureImageAsync(server);
        await EnsureImageAsync("debian-13");

        var id = Guid.NewGuid().ToString("N")[..10];
        var network = $"runova-sshguard-{id}";
        var host = $"runova-sshguard-srv-{id}";
        var guesser = $"runova-sshguard-bad-{id}";
        var bystander = $"runova-sshguard-ok-{id}";
        try
        {
            var subnet = await CreateNetworkAsync(network);
            var hostIp = subnet + ".10";
            var guesserIp = subnet + ".66";
            var bystanderIp = subnet + ".67";
            await DockerCli.CheckedAsync(
                ["run", "-d", "--name", host, "--hostname", "sshguard", "--network", network, "--ip", hostIp,
                    "--privileged", "--cgroupns=private", "--tmpfs", "/run", "--tmpfs", "/run/lock", image],
                _minute,
                Cancel);
            foreach (var (name, ip) in new[] { (guesser, guesserIp), (bystander, bystanderIp) })
            {
                await DockerCli.CheckedAsync(
                    ["run", "-d", "--name", name, "--network", network, "--ip", ip, "--entrypoint", "sleep", ClientImage, "infinity"],
                    _minute,
                    Cancel);
            }

            await WaitForSshAsync(bystander, hostIp);

            var machine = new DockerExec(host);
            var kind = server.EndsWith("-ufw", StringComparison.Ordinal) ? FirewallBackendKind.Ufw : FirewallBackendKind.Firewalld;
            IFirewallBackend backend = kind == FirewallBackendKind.Ufw
                ? new UfwBackend(machine, machine, machine)
                : new FirewalldBackend(machine, machine, machine);
            await TurnOnFirewallWithSshAsync(host, kind);

            Assert.True(await ReachesSshAsync(guesser, hostIp), "Before any block, the guessing client should reach port 22 through the firewall.");
            Assert.True(await ReachesSshAsync(bystander, hostIp), "Before any block, the other client should reach port 22 through the firewall.");

            // The guesses, and the core finding them in the journal.
            await GuessAsync(guesser, hostIp);
            var flagged = await FlaggedAsync(host, IPAddress.Parse(guesserIp));
            Assert.Contains(flagged, found => found.Address.Equals(IPAddress.Parse(guesserIp)));
            Assert.DoesNotContain(flagged, found => found.Address.Equals(IPAddress.Parse(bystanderIp)));

            // The block, through the backend's own guard steps.
            Assert.True(FirewallGuardRules.TryParseAddress(guesserIp, out _, out var guarded, out var problem), problem);
            var rules = FirewallGuardRules.For(kind, guarded, [SshPort]);
            var log = new List<string>();
            var before = await backend.ReadAsync(Cancel);
            Assert.True(before.Active, $"The firewall should be on before blocking. Warnings: {string.Join(" | ", before.Warnings)}");
            await backend.RunStepsAsync(backend.GuardSteps(before, rules, add: true), log.Add, Cancel);

            var blocked = await backend.ReadAsync(Cancel);
            var evidence = await FirewallListingAsync(host, kind);
            Assert.True(
                rules.All(guard => blocked.Rules.Any(read => FirewallGuardRules.Same(read, guard))),
                $"The guard rule should read back from the firewall.\nSteps:\n{string.Join('\n', log)}\n{evidence}");
            Assert.True(
                blocked.Rules.Any(rule => rule.Action == FirewallAction.Allow && rule.Ports is { } ports && ports.Contains(SshPort)),
                $"The firewall's SSH allow should still be there beside the block.\n{evidence}");
            Assert.False(
                await ReachesSshAsync(guesser, hostIp),
                $"The blocked client still reached port 22, so the deny did not land before the SSH allow.\nSteps:\n{string.Join('\n', log)}\n{evidence}");
            Assert.True(
                await ReachesSshAsync(bystander, hostIp),
                $"Another client lost port 22 too, so the block was not limited to the guessing address.\n{evidence}");

            // The block ends: the same remove steps the expiry sweep runs.
            log.Clear();
            await backend.RunStepsAsync(backend.GuardSteps(blocked, rules, add: false), log.Add, Cancel);

            var after = await backend.ReadAsync(Cancel);
            evidence = await FirewallListingAsync(host, kind);
            Assert.False(
                after.Rules.Any(read => rules.Any(guard => FirewallGuardRules.Same(read, guard))),
                $"The guard rule should be gone once the block ends.\nSteps:\n{string.Join('\n', log)}\n{evidence}");
            Assert.True(after.Active, "Ending a block should leave the firewall on.");
            Assert.True(await ReachesSshAsync(guesser, hostIp), $"Once the block ended, the client should reach port 22 again.\n{evidence}");
            Assert.True(await ReachesSshAsync(bystander, hostIp), $"The other client should still reach port 22.\n{evidence}");
        }
        finally
        {
            await DockerCli.RunAsync(["rm", "-f", host, guesser, bystander], _minute, CancellationToken.None);
            await DockerCli.RunAsync(["network", "rm", network], _minute, CancellationToken.None);
        }
    }

    /// <summary>
    /// Sign-ins (T033) as real sshd logs them: one with a key and one with a password, read from
    /// the journal by the same reader. The key sign-in names the key's type and the fingerprint
    /// ssh-keygen gives for it; the password one names none.
    /// </summary>
    [Theory]
    [InlineData("debian-13")]
    [InlineData("ubuntu-24.04")]
    public async Task Sign_ins_are_read_from_the_journal_with_their_user_method_and_key(string server)
    {
        DockerCli.RequireAvailable();
        await EnsureImageAsync(server);
        await EnsureImageAsync("debian-13");

        var id = Guid.NewGuid().ToString("N")[..10];
        var network = $"runova-signin-{id}";
        var host = $"runova-signin-srv-{id}";
        var client = $"runova-signin-cli-{id}";
        try
        {
            var subnet = await CreateNetworkAsync(network);
            var hostIp = subnet + ".10";
            var clientIp = subnet + ".66";
            await DockerCli.CheckedAsync(
                ["run", "-d", "--name", host, "--hostname", "signin", "--network", network, "--ip", hostIp,
                    "--privileged", "--cgroupns=private", "--tmpfs", "/run", "--tmpfs", "/run/lock", $"runova-test-server:{server}"],
                _minute,
                Cancel);
            await DockerCli.CheckedAsync(
                ["run", "-d", "--name", client, "--network", network, "--ip", clientIp, "--entrypoint", "sleep", ClientImage, "infinity"],
                _minute,
                Cancel);
            await WaitForSshAsync(client, hostIp);

            await DockerCli.CheckedAsync(["exec", client, "ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "signin-test", "-f", "/root/id_signin"], _minute, Cancel);
            var publicKey = await DockerCli.CheckedAsync(["exec", client, "cat", "/root/id_signin.pub"], _minute, Cancel);
            var listed = (await DockerCli.CheckedAsync(["exec", client, "ssh-keygen", "-l", "-f", "/root/id_signin.pub"], _minute, Cancel)).Split(' ');
            await DockerCli.CheckedAsync(["exec", host, "install", "-d", "-m", "700", "-o", "deployer", "-g", "deployer", "/home/deployer/.ssh"], _minute, Cancel);
            await DockerCli.CheckedAsync(
                ["exec", "-i", host, "install", "-m", "600", "-o", "deployer", "-g", "deployer", "/dev/stdin", "/home/deployer/.ssh/authorized_keys"],
                _minute,
                Cancel,
                Encoding.UTF8.GetBytes(publicKey));
            string[] common = ["-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "BatchMode=no"];
            await DockerCli.CheckedAsync(
                ["exec", client, "timeout", "60", "ssh", .. common, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-i", "/root/id_signin", "-l", "deployer", hostIp, "true"],
                TimeSpan.FromMinutes(2),
                Cancel);
            await DockerCli.CheckedAsync(["exec", client, "sh", "-c", "printf '#!/bin/sh\\necho root-test-pw\\n' > /tmp/pw && chmod +x /tmp/pw"], _minute, Cancel);
            await DockerCli.CheckedAsync(
                ["exec", "-e", "SSH_ASKPASS=/tmp/pw", "-e", "SSH_ASKPASS_REQUIRE=force", "-e", "DISPLAY=x", client,
                    "timeout", "60", "ssh", .. common, "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password", "-l", "root", hostIp, "true"],
                TimeSpan.FromMinutes(2),
                Cancel);

            var reader = new SshLogReader(new DockerExec(host), new LogFiles(Path.Combine(Path.GetTempPath(), "runova-no-logs")), TimeProvider.System, new SshLogReaderOptions());
            var position = SshLogPosition.Start;
            var seen = new List<SshEvent>();
            var until = DateTimeOffset.UtcNow.AddSeconds(30);
            while (seen.Count(e => e.Kind == SshEventKind.Accepted) < 2)
            {
                var batch = await reader.ReadAsync(position, Cancel);
                Assert.Null(batch.Problem);
                position = batch.Position;
                seen.AddRange(batch.Events);
                Assert.True(
                    DateTimeOffset.UtcNow < until || seen.Count(e => e.Kind == SshEventKind.Accepted) >= 2,
                    "Both sign-ins were not read from the journal within 30 seconds. Events read:\n"
                    + string.Join('\n', seen.Select(found => $"{found.Kind} {found.Address} {found.User} {found.Method} {found.Key}")));
                await Task.Delay(TimeSpan.FromSeconds(1), Cancel);
            }

            var signIns = seen.Where(e => e.Kind == SshEventKind.Accepted).ToList();
            var withKey = Assert.Single(signIns, e => e.User == "deployer");
            var withPassword = Assert.Single(signIns, e => e.User == "root");
            Assert.Equal(IPAddress.Parse(clientIp), withKey.Address);
            Assert.Equal("publickey", withKey.Method);
            Assert.Equal($"ED25519 {listed[1]}", withKey.Key);
            Assert.Equal(IPAddress.Parse(clientIp), withPassword.Address);
            Assert.Equal("password", withPassword.Method);
            Assert.Null(withPassword.Key);
        }
        finally
        {
            await DockerCli.RunAsync(["rm", "-f", host, client], _minute, CancellationToken.None);
            await DockerCli.RunAsync(["network", "rm", network], _minute, CancellationToken.None);
        }
    }

    /// <summary>
    /// Builds a test server image from apps/server-core/test-servers when this machine does not
    /// have it, so the nightly runner needs no build step of its own. A -ufw or -firewalld image is
    /// built on its base image, so the base is made first. An image already there is used as it is.
    /// </summary>
    private static async Task EnsureImageAsync(string folder)
    {
        var image = $"runova-test-server:{folder}";
        var found = await DockerCli.RunAsync(["image", "inspect", "--format", "{{.Id}}", image], _minute, Cancel);
        if (found.Succeeded)
        {
            return;
        }

        var dash = folder.LastIndexOf('-');
        if (folder.EndsWith("-ufw", StringComparison.Ordinal) || folder.EndsWith("-firewalld", StringComparison.Ordinal))
        {
            await EnsureImageAsync(folder[..dash]);
        }

        var context = Path.Combine(TestServersFolder(), folder);
        var built = await DockerCli.RunAsync(["build", "-q", "-t", image, context], TimeSpan.FromMinutes(15), Cancel);
        Assert.True(built.Succeeded, $"docker build -t {image} {context} failed: {built.Describe()}");
    }

    /// <summary>apps/server-core/test-servers, found by walking up from the test assembly.</summary>
    private static string TestServersFolder()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "test-servers");
            if (Directory.Exists(Path.Combine(candidate, "debian-13")))
            {
                return candidate;
            }
        }

        Assert.Fail("apps/server-core/test-servers was not found above " + AppContext.BaseDirectory);
        return string.Empty;
    }

    /// <summary>A user-defined network with fixed addresses, on a /24 no other network on this engine uses. Returns its first three octets.</summary>
    private static async Task<string> CreateNetworkAsync(string name)
    {
        DockerResult? last = null;
        for (var attempt = 0; attempt < 8; attempt++)
        {
            var prefix = $"10.231.{Random.Shared.Next(1, 255).ToString(CultureInfo.InvariantCulture)}";
            last = await DockerCli.RunAsync(["network", "create", "--subnet", prefix + ".0/24", name], _minute, Cancel);
            if (last.Succeeded)
            {
                return prefix;
            }
        }

        Assert.Fail($"docker network create {name} failed for every subnet tried: {last!.Describe()}");
        return string.Empty;
    }

    /// <summary>Waits for the server to boot far enough that sshd takes connections.</summary>
    private static async Task WaitForSshAsync(string from, string hostIp)
    {
        var until = DateTimeOffset.UtcNow.AddMinutes(2);
        while (!await ReachesSshAsync(from, hostIp))
        {
            Assert.True(DateTimeOffset.UtcNow < until, $"sshd on {hostIp} did not take connections within two minutes.");
            await Task.Delay(TimeSpan.FromSeconds(1), Cancel);
        }
    }

    /// <summary>
    /// ufw: allow 22/tcp, then on (as a fresh server is set up). firewalld: running, with the ssh
    /// service open in the default zone at runtime and in the saved settings alike.
    /// </summary>
    private static async Task TurnOnFirewallWithSshAsync(string host, FirewallBackendKind kind)
    {
        if (kind == FirewallBackendKind.Ufw)
        {
            await DockerCli.CheckedAsync(["exec", host, "ufw", "allow", "22/tcp"], _minute, Cancel);
            await DockerCli.CheckedAsync(["exec", host, "ufw", "--force", "enable"], _minute, Cancel);
            return;
        }

        await DockerCli.CheckedAsync(["exec", host, "systemctl", "start", "firewalld"], _minute, Cancel);
        var until = DateTimeOffset.UtcNow.AddMinutes(1);
        while ((await DockerCli.RunAsync(["exec", host, "firewall-cmd", "--state"], _minute, Cancel)).Output.Trim() != "running")
        {
            Assert.True(DateTimeOffset.UtcNow < until, "firewalld did not start within a minute.");
            await Task.Delay(TimeSpan.FromSeconds(1), Cancel);
        }

        foreach (var saved in new[] { false, true })
        {
            List<string> query = ["exec", host, "firewall-cmd", .. saved ? ["--permanent"] : Array.Empty<string>()];
            if (!(await DockerCli.RunAsync([.. query, "--query-service=ssh"], _minute, Cancel)).Succeeded)
            {
                await DockerCli.CheckedAsync([.. query, "--add-service=ssh"], _minute, Cancel);
            }
        }
    }

    /// <summary>Whether a new TCP connection from the container reaches the server's port 22 within five seconds.</summary>
    private static async Task<bool> ReachesSshAsync(string from, string hostIp)
    {
        var result = await DockerCli.RunAsync(
            ["exec", from, "timeout", "5", "bash", "-c", $"echo > /dev/tcp/{hostIp}/{SshPort.ToString(CultureInfo.InvariantCulture)}"],
            _minute,
            Cancel);
        return result.Succeeded;
    }

    /// <summary>Real SSH logins as root with a wrong password, the password given by SSH_ASKPASS.</summary>
    private static async Task GuessAsync(string guesser, string hostIp)
    {
        await DockerCli.CheckedAsync(["exec", guesser, "sh", "-c", "printf '#!/bin/sh\\necho wrong-pw\\n' > /tmp/pw && chmod +x /tmp/pw"], _minute, Cancel);
        for (var login = 0; login < Logins; login++)
        {
            var result = await DockerCli.RunAsync(
                ["exec", "-e", "SSH_ASKPASS=/tmp/pw", "-e", "SSH_ASKPASS_REQUIRE=force", "-e", "DISPLAY=x", guesser,
                    "timeout", "60", "ssh",
                    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "PubkeyAuthentication=no",
                    "-o", "PreferredAuthentications=password",
                    "-o", "NumberOfPasswordPrompts=" + PromptsPerLogin.ToString(CultureInfo.InvariantCulture),
                    "-l", "root", hostIp, "true"],
                TimeSpan.FromMinutes(2),
                Cancel);
            Assert.False(result.Succeeded, $"A login with a wrong password got in: {result.Describe()}");
        }
    }

    /// <summary>
    /// Reads the server's journal through the core's reader, from the start as on the core's first
    /// read, and feeds what it finds to the detector until the guesser is flagged (journald may take
    /// a moment to have the last lines).
    /// </summary>
    private static async Task<List<SshFlagged>> FlaggedAsync(string host, IPAddress guesser)
    {
        var reader = new SshLogReader(new DockerExec(host), new LogFiles(Path.Combine(Path.GetTempPath(), "runova-no-logs")), TimeProvider.System, new SshLogReaderOptions());
        var detector = new SshGuessDetector(TimeProvider.System);
        detector.Configure(attempts: Logins * PromptsPerLogin, windowMinutes: 10);
        var position = SshLogPosition.Start;
        var flagged = new List<SshFlagged>();
        var seen = new List<SshEvent>();
        var until = DateTimeOffset.UtcNow.AddSeconds(30);
        while (!flagged.Any(found => found.Address.Equals(guesser)))
        {
            var batch = await reader.ReadAsync(position, Cancel);
            Assert.Null(batch.Problem);
            position = batch.Position;
            seen.AddRange(batch.Events);
            flagged.AddRange(detector.Observe(batch.Events).Flagged);
            if (flagged.Any(found => found.Address.Equals(guesser)))
            {
                break;
            }

            Assert.True(
                DateTimeOffset.UtcNow < until,
                $"The detector did not flag {guesser} from the journal within 30 seconds. Events read:\n"
                + string.Join('\n', seen.Select(found => $"{found.Kind} {found.Address} port {found.Port} user {found.User}")));
            await Task.Delay(TimeSpan.FromSeconds(1), Cancel);
        }

        return flagged;
    }

    /// <summary>What the firewall holds, for failure messages: the backend's own listing and the kernel's ruleset.</summary>
    private static async Task<string> FirewallListingAsync(string host, FirewallBackendKind kind)
    {
        var listing = new StringBuilder();
        string[][] commands = kind == FirewallBackendKind.Ufw
            ? [["ufw", "status", "numbered"], ["iptables", "-S", "ufw-user-input"]]
            : [["firewall-cmd", "--list-all"], ["firewall-cmd", "--permanent", "--list-all"], ["nft", "list", "ruleset"]];
        foreach (var command in commands)
        {
            var result = await DockerCli.RunAsync(["exec", host, .. command], _minute, CancellationToken.None);
            listing.Append(CultureInfo.InvariantCulture, $"$ {string.Join(' ', command)}\n{result.Output}{result.Error}\n");
        }

        return listing.ToString();
    }

    /// <summary>
    /// The core's view of a server, run inside its container: programs through docker exec (one
    /// argument per argument, no shell) and its files read and written the same way.
    /// </summary>
    private sealed class DockerExec(string container) : IProcessRunner, IFirewallCommands, ISystemFiles
    {
        public async Task<ProcessResult> RunAsync(ProcessSpec spec, Action<OutputLine>? onLine = null, CancellationToken cancellationToken = default)
        {
            ArgumentNullException.ThrowIfNull(spec);
            List<string> arguments = ["exec"];
            if (spec.StandardInput is not null)
            {
                arguments.Add("-i");
            }

            foreach (var (name, value) in ProcessRunner.LinuxEnvironment.Concat(spec.Environment))
            {
                arguments.Add("-e");
                arguments.Add($"{name}={value}");
            }

            if (spec.WorkingDirectory is { } directory)
            {
                arguments.Add("-w");
                arguments.Add(directory);
            }

            arguments.Add(container);
            arguments.Add(spec.Program);
            arguments.AddRange(spec.Arguments);
            try
            {
                var result = await DockerCli.RunAsync(
                    arguments,
                    spec.Timeout,
                    cancellationToken,
                    spec.StandardInput is { } input ? Encoding.UTF8.GetBytes(input) : null);
                if (onLine is not null)
                {
                    foreach (var line in FirewallSteps.Lines(result.Output))
                    {
                        onLine(new OutputLine(OutputStream.Out, line));
                    }

                    foreach (var line in FirewallSteps.Lines(result.Error))
                    {
                        onLine(new OutputLine(OutputStream.Err, line));
                    }
                }

                return new ProcessResult(result.ExitCode, result.Output, result.Error, TimedOut: false, OutputTruncated: false);
            }
            catch (TimeoutException)
            {
                return new ProcessResult(-1, string.Empty, string.Empty, TimedOut: true, OutputTruncated: false);
            }
        }

        public Task<ProcessResult> RunAsync(ProcessSpec command, string description, CancellationToken cancellationToken) =>
            RunAsync(command, onLine: null, cancellationToken);

        public string? ReadText(string path)
        {
            var result = Exec(["cat", "--", path]);
            return result.Succeeded ? result.Output : null;
        }

        public bool Exists(string path) => Exec(["test", "-e", path]).Succeeded;

        public void WriteText(string path, string content, UnixFileMode mode)
        {
            var written = Exec(["tee", "--", path], Encoding.UTF8.GetBytes(content));
            Assert.True(written.Succeeded, $"Writing {path} on {container} failed: {written.Describe()}");
            var chmod = Exec(["chmod", Convert.ToString((int)mode, 8), "--", path]);
            Assert.True(chmod.Succeeded, $"chmod {path} on {container} failed: {chmod.Describe()}");
        }

        public void Delete(string path) => Exec(["rm", "-f", "--", path]);

        private DockerResult Exec(string[] command, byte[]? input = null) =>
            DockerCli.RunAsync(["exec", .. input is null ? Array.Empty<string>() : ["-i"], container, .. command], _minute, CancellationToken.None, input)
                .GetAwaiter().GetResult();
    }
}
