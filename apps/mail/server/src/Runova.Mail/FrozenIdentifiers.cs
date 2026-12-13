namespace Runova.Mail;

/// <summary>
/// Strings that are inputs to encryption, so they must never change. Data Protection derives every
/// key from the application name and the purpose: changing one leaves everything sealed under it
/// unreadable. Nobody sees them.
/// </summary>
internal static class FrozenIdentifiers
{
    public const string DataProtectionApplicationName = "runova-mail";

    public const string SecondFactorPurpose = "Runova.Mail.SecondFactor.v1";
    public const string AccessTokenPurpose = "Runova.Mail.AccessToken.v1";
    public const string SessionCookiePurpose = "Runova.Mail.SessionCookie.v1";

    /// <summary>Seals the key every mail file's own key comes from.</summary>
    public const string ObjectMasterKeyPurpose = "Runova.Mail.ObjectMasterKey.v1";

    /// <summary>Seals the server's other secrets. Each one's name follows as a purpose of its own.</summary>
    public const string ServerSecretPurpose = "Runova.Mail.ServerSecret.v1";

    /// <summary>Goes before an object's name in the HKDF info of its key.</summary>
    public const string ObjectKeyLabel = "Runova.Mail.Object.v1|";
}
