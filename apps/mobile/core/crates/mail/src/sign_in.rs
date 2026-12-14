//! Signing in, one step at a time: the email address, the server when it is not where it usually
//! is, the password, and a code or a new password when the account needs one.

use crate::accounts::{Saved, load_tokens, save_tokens};
use crate::engine::Runner;
use crate::find::{Found, domain_of, look, name_of, server_address, usual_address};
use crate::http::{ApiError, Payload, Problem};
use crate::letters::is_plain_id;
use crate::session::{Account, Granted, now_ms};
use crate::view::{SignInStep, SignInView};
use reqwest::Method;
use serde_json::json;
use std::future::Future;
use zeroize::Zeroizing;

const MINUTE_MS: i64 = 60_000;

pub(crate) struct SignIn {
    /// Goes up with every request and every step back, so an answer nobody waits for is dropped.
    round: u64,
    step: SignInStep,
    email: String,
    server: String,
    password: Zeroizing<String>,
    /// Signed in, but the password has to change before it counts.
    granted: Option<Granted>,
    busy: bool,
    problem: Option<String>,
}

impl Default for SignIn {
    fn default() -> Self {
        Self {
            round: 0,
            step: SignInStep::Email,
            email: String::new(),
            server: String::new(),
            password: Zeroizing::default(),
            granted: None,
            busy: false,
            problem: None,
        }
    }
}

impl SignIn {
    pub fn view(&self, can_cancel: bool) -> SignInView {
        SignInView {
            step: self.step,
            email: self.email.clone(),
            server: name_of(&self.server).to_owned(),
            busy: self.busy,
            problem: self.problem.clone(),
            can_cancel,
        }
    }

    fn go(&mut self, step: SignInStep) {
        self.step = step;
        self.problem = None;
    }
}

/// Six digits come from the authenticator app, maybe with a space. Anything else is a recovery code.
pub(crate) fn code_or_recovery(typed: &str) -> (Option<String>, Option<String>) {
    let digits = typed.replace(' ', "");
    if digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_digit()) {
        return (Some(digits), None);
    }
    let typed = typed.trim();
    (None, (!typed.is_empty()).then(|| typed.to_owned()))
}

/// Why a sign-in was refused.
fn refusal(error: &ApiError, step: SignInStep) -> String {
    match error {
        ApiError::Refused(Problem { slug, retry_at, .. }) if slug == "sign-in-blocked" => {
            match retry_at.map(|at| ((at - now_ms()).max(1) + MINUTE_MS - 1) / MINUTE_MS) {
                Some(1) => "Too many wrong tries. Try again in a minute.".to_owned(),
                Some(minutes) => format!("Too many wrong tries. Try again in {minutes} minutes."),
                None => "Too many wrong tries. Wait a while before you try again.".to_owned(),
            }
        }
        _ if error.is("invalid-credentials") => match step {
            SignInStep::Code => "That code is not right, or it has run out.".to_owned(),
            _ => "That email address or password is not right.".to_owned(),
        },
        _ => error.text(),
    }
}

/// Why the account a server names cannot be one of its own. `known` is the server an account with
/// this id came from.
fn impostor(id: &str, server: &str, known: Option<&str>) -> Option<String> {
    if !is_plain_id(id) {
        // It becomes the name of a folder, which goes when somebody signs out.
        return Some(format!(
            "{} gave an answer that makes no sense.",
            name_of(server)
        ));
    }
    let other = known.filter(|known| *known != server)?;
    Some(format!(
        "This account is on your phone already, from {}. Sign out of it there first.",
        name_of(other)
    ))
}

impl Runner {
    /// `then` with the answer, if the sign-in still waits for it.
    fn attempt<T: Send + 'static>(
        &mut self,
        work: impl Future<Output = T> + Send + 'static,
        then: impl FnOnce(&mut Runner, T) + Send + 'static,
    ) {
        let Some(sign_in) = self.sign_in.as_mut() else {
            return;
        };
        sign_in.round += 1;
        sign_in.busy = true;
        sign_in.problem = None;
        let round = sign_in.round;
        self.work(work, move |runner, done| {
            if let Some(sign_in) = runner.sign_in.as_mut().filter(|s| s.round == round) {
                sign_in.busy = false;
                then(runner, done);
            }
        });
    }

    fn refuse_sign_in(&mut self, text: impl Into<String>) {
        if let Some(sign_in) = self.sign_in.as_mut() {
            sign_in.problem = Some(text.into());
        }
    }

    fn go(&mut self, step: SignInStep) {
        if let Some(sign_in) = self.sign_in.as_mut() {
            sign_in.go(step);
        }
    }

    pub fn sign_in_again(&mut self, id: &str) {
        if let Some(account) = self.index.get(id) {
            self.sign_in = Some(SignIn {
                step: SignInStep::Password,
                email: account.email.clone(),
                server: account.server.clone(),
                ..SignIn::default()
            });
        }
    }

    pub fn sign_in_back(&mut self) {
        if let Some(sign_in) = self.sign_in.as_mut() {
            sign_in.round += 1;
            sign_in.busy = false;
            sign_in.granted = None;
            sign_in.password = Zeroizing::default();
            sign_in.go(match sign_in.step {
                SignInStep::Code | SignInStep::NewPassword => SignInStep::Password,
                _ => SignInStep::Email,
            });
        }
    }

    pub fn submit_email(&mut self, email: &str) {
        let Some(sign_in) = self.sign_in.as_mut() else {
            return;
        };
        sign_in.email = email.trim().to_owned();
        match domain_of(&sign_in.email).and_then(usual_address) {
            Some(address) => self.look_at(address, true),
            None => self.refuse_sign_in("Enter your whole email address, such as sam@example.com."),
        }
    }

    pub fn submit_server(&mut self, typed: &str) {
        match server_address(typed) {
            Some(address) => self.look_at(address, false),
            None => self.refuse_sign_in("Enter an address such as mail.example.com."),
        }
    }

    /// Looks whether a mail server is there. A guess that was wrong is not the person's mistake.
    fn look_at(&mut self, address: String, is_guess: bool) {
        let (http, base) = (self.http.clone(), (self.deps.reach)(&address));
        self.attempt(
            async move { look(&http, &base).await },
            move |runner, found| {
                let name = name_of(&address).to_owned();
                match found {
                    Ok(Found::Server) => {
                        if let Some(sign_in) = runner.sign_in.as_mut() {
                            sign_in.server = address;
                        }
                        runner.go(SignInStep::Password);
                    }
                    Ok(Found::NotSetUp) => runner.refuse_sign_in(format!(
                        "The mail server at {name} is not set up yet. Open it in a browser to finish that."
                    )),
                    _ if is_guess => runner.go(SignInStep::Server),
                    Ok(Found::Nothing) => {
                        runner.refuse_sign_in(format!("There is no Runova Mail server at {name}."));
                    }
                    Err(_) => runner.refuse_sign_in(format!(
                        "Couldn't reach {name}. Check the address and your connection."
                    )),
                }
            },
        );
    }

    pub fn submit_password(&mut self, password: String) {
        let Some(sign_in) = self.sign_in.as_mut() else {
            return;
        };
        sign_in.password = Zeroizing::new(password);
        if sign_in.password.is_empty() {
            return self.refuse_sign_in("Enter your password.");
        }
        self.ask_for_tokens(None, SignInStep::Password);
    }

    pub fn submit_code(&mut self, code: &str) {
        match code.trim() {
            "" => self.refuse_sign_in("Enter the code from your authenticator app."),
            code => self.ask_for_tokens(Some(code.to_owned()), SignInStep::Code),
        }
    }

    fn ask_for_tokens(&mut self, code: Option<String>, step: SignInStep) {
        let Some(sign_in) = self.sign_in.as_ref() else {
            return;
        };
        let (digits, recovery) = code_or_recovery(code.as_deref().unwrap_or_default());
        let body = json!({
            "email": sign_in.email,
            "password": *sign_in.password,
            "recoveryCode": recovery,
            "code": digits,
            "client": self.deps.platform,
            "deviceName": self.deps.device_name,
        });
        let (http, base) = (self.http.clone(), (self.deps.reach)(&sign_in.server));
        self.attempt(
            async move {
                let url = format!("{base}/api/v1/auth/tokens");
                http.json::<Granted>(Method::POST, &url, None, &Payload::Json(body))
                    .await
            },
            move |runner, answer| match answer {
                Ok(granted) if granted.account.must_change_password => {
                    if let Some(sign_in) = runner.sign_in.as_mut() {
                        sign_in.granted = Some(granted);
                    }
                    runner.go(SignInStep::NewPassword);
                }
                Ok(granted) => runner.welcome(&granted),
                Err(error) if error.is("two-factor-required") => runner.go(SignInStep::Code),
                Err(error) => runner.refuse_sign_in(refusal(&error, step)),
            },
        );
    }

    pub fn submit_new_password(&mut self, password: &str) {
        let Some((sign_in, granted)) = self
            .sign_in
            .as_ref()
            .and_then(|s| Some((s, s.granted.as_ref()?)))
        else {
            return;
        };
        let token = granted.access_token.clone();
        let body = json!({ "currentPassword": *sign_in.password, "newPassword": password });
        let (http, base) = (self.http.clone(), (self.deps.reach)(&sign_in.server));
        self.attempt(
            async move {
                let url = format!("{base}/api/v1/me/password");
                http.json::<Account>(Method::PUT, &url, Some(&token), &Payload::Json(body))
                    .await
            },
            |runner, answer| match answer {
                Ok(_) => {
                    if let Some(granted) = runner.sign_in.as_mut().and_then(|s| s.granted.take()) {
                        runner.welcome(&granted);
                    }
                }
                Err(error) => runner.refuse_sign_in(refusal(&error, SignInStep::NewPassword)),
            },
        );
    }

    /// The account is on the phone from here on, unless its id says otherwise: everything there is of
    /// an account goes by it, and it is the server that says what it is.
    fn welcome(&mut self, granted: &Granted) {
        let id = &granted.account.id;
        let Some(server) = self.sign_in.as_ref().map(|s| s.server.clone()) else {
            return;
        };
        let known = self.index.get(id).map(|a| a.server.as_str());
        if let Some(problem) = impostor(id, &server, known) {
            self.say_goodbye(&server, granted.tokens());
            return self.refuse_sign_in(problem);
        }
        let Some(sign_in) = self.sign_in.take() else {
            return;
        };
        let account = &granted.account;
        // Signed in here before, so that sign-in would stay behind on the server.
        if let Some(before) = load_tokens(&*self.deps.secure, &account.id) {
            self.say_goodbye(&sign_in.server, before);
        }
        save_tokens(&*self.deps.secure, &account.id, &granted.tokens());
        self.has_new_session(&account.id);
        self.index.put(Saved {
            id: account.id.clone(),
            server: sign_in.server.clone(),
            email: account.email.clone(),
            name: account.display_name.clone(),
            is_signed_out: false,
        });
        self.save_accounts();
        self.open_place("inbox");
        self.wake(&account.id);
        self.settle_push();
    }
}

#[cfg(test)]
mod tests {
    use super::impostor;

    const HERE: &str = "https://mail.example.com";
    const ID: &str = "11111111-0000-4000-8000-000000000001";

    #[test]
    fn an_account_is_taken_from_its_own_server_only() {
        assert_eq!(impostor(ID, HERE, None), None);
        assert_eq!(impostor(ID, HERE, Some(HERE)), None);
        let other = impostor(ID, HERE, Some("https://mail.example.org")).unwrap();
        assert!(other.contains("mail.example.org"), "{other}");
    }

    #[test]
    fn an_id_that_is_a_path_is_no_account() {
        for id in ["", ".", "..", "../../databases", "/data", "C:\\x", "a/b"] {
            assert!(impostor(id, HERE, None).is_some(), "{id:?}");
        }
    }
}
