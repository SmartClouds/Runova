//! The phone's passphrase estimate against what the desktop's makes of the same samples.

use runova_sync::strength::{
    COMMON_PASSWORDS, PassphraseProblem, estimate_bits, estimate_score, passphrase_problem,
};
use serde_json::Value;

fn vectors() -> Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../../../packages/protocol/test-vectors/strength-v1.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).expect("the vector file")).expect("json")
}

#[test]
fn scores_every_sample_as_the_desktop_does() {
    for case in vectors()["cases"].as_array().unwrap() {
        let input = case["input"].as_str().unwrap();
        let bits = (estimate_bits(input) * 10.0).round() / 10.0;
        assert_eq!(bits, case["bits"].as_f64().unwrap(), "{input:?}");
        assert_eq!(
            u64::from(estimate_score(input)),
            case["score"].as_u64().unwrap(),
            "{input:?}"
        );
    }
}

#[test]
fn knows_the_same_common_passwords() {
    let file = vectors();
    let theirs: Vec<&str> = file["common"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w.as_str().unwrap())
        .collect();
    let ours: Vec<&str> = COMMON_PASSWORDS.split_whitespace().collect();
    assert_eq!(ours, theirs);
}

#[test]
fn a_first_key_needs_a_passphrase_the_desktop_would_take() {
    assert_eq!(
        passphrase_problem("eleven char"),
        Some(PassphraseProblem::Short)
    );
    for weak in [
        "password1234",
        "aaaaaaaaaaaa",
        "qwertyuiop12",
        "summer2024!!",
    ] {
        assert_eq!(
            passphrase_problem(weak),
            Some(PassphraseProblem::Weak),
            "{weak}"
        );
    }
    assert_eq!(passphrase_problem("violet lantern orbit 42"), None);
    // A recovery phrase is always good enough, as on the desktop.
    let phrase = runova_crypto::phrase::entropy_to_phrase(&[7; 32]);
    assert_eq!(passphrase_problem(&phrase), None);
}
