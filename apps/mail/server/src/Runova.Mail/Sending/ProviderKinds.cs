namespace Runova.Mail.Sending;

/// <summary>The services this server can send through.</summary>
internal static class ProviderKinds
{
    public const string Resend = "resend";
    public const string SendGrid = "sendgrid";
    public const string Brevo = "brevo";

    public static readonly IReadOnlyList<string> All = [Resend, SendGrid, Brevo];
}

/// <summary>Whether a domain can send.</summary>
internal static class DomainSendingStates
{
    /// <summary>No provider sends for it.</summary>
    public const string NotSetUp = "notSetUp";

    /// <summary>It is added at the provider and its records are written. A try that stopped goes on by itself.</summary>
    public const string SettingUp = "settingUp";

    /// <summary>The records are written, and the provider has not seen them yet.</summary>
    public const string Checking = "checking";
    public const string Ready = "ready";

    /// <summary>Somebody has to do something. The problem says what.</summary>
    public const string Broken = "broken";
}
