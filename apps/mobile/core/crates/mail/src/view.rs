//! What the screens draw. The core pushes a whole view each time something in it changed.

#[uniffi::export(with_foreign)]
pub trait MailListener: Send + Sync {
    fn on_view(&self, view: MailView);
}

#[derive(Debug, Clone, Default, PartialEq, uniffi::Record)]
pub struct MailView {
    pub accounts: Vec<AccountView>,
    /// Set while somebody signs in: on a new phone, or to add an account.
    pub sign_in: Option<SignInView>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct AccountView {
    pub id: String,
    pub email: String,
    pub name: String,
    /// The host of its mail server.
    pub server: String,
    pub initials: String,
    /// Which of the kit's six avatar colors it has.
    pub tone: u32,
    pub is_active: bool,
    /// The server ended the sign-in, so the password is needed again.
    pub is_signed_out: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SignInStep {
    Email,
    /// No mail server was found for the address, so the person says where it is.
    Server,
    Password,
    /// From the authenticator app, or one of the recovery codes.
    Code,
    /// Somebody else chose the password, so it is changed before anything else.
    NewPassword,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SignInView {
    pub step: SignInStep,
    pub email: String,
    /// The host of the mail server, once it is known.
    pub server: String,
    pub busy: bool,
    pub problem: Option<String>,
    /// There are accounts already, so signing in can be left.
    pub can_cancel: bool,
}
