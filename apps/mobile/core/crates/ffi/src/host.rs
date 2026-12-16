//! The words of the host a project's code lives on. The computer says which one it is; an older
//! computer says nothing, and then it is GitHub, which is all a project could be on before.

/// How one host names the things the phone shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostWords {
    /// "GitHub" or "GitLab".
    pub name: &'static str,
    /// "pull request" or "merge request".
    pub change: &'static str,
    /// "Pull request" or "Merge request".
    pub change_title: &'static str,
    /// What goes before a change's number: `#12` or `!12`.
    pub sigil: char,
    /// What one CI definition is called: "workflow" or "pipeline".
    pub workflow: &'static str,
    /// What one CI run is called: "run" or "pipeline".
    pub run: &'static str,
    pub gitlab: bool,
}

const GITHUB: HostWords = HostWords {
    name: "GitHub",
    change: "pull request",
    change_title: "Pull request",
    sigil: '#',
    workflow: "workflow",
    run: "run",
    gitlab: false,
};

const GITLAB: HostWords = HostWords {
    name: "GitLab",
    change: "merge request",
    change_title: "Merge request",
    sigil: '!',
    workflow: "pipeline",
    run: "pipeline",
    gitlab: true,
};

impl HostWords {
    /// The words for the host the computer named, GitHub's for none or one it does not know.
    pub fn of(host: Option<&str>) -> Self {
        match host {
            Some("gitlab") => GITLAB,
            _ => GITHUB,
        }
    }

    /// "!12" or "#12".
    pub fn number(&self, number: u32) -> String {
        format!("{}{number}", self.sigil)
    }
}

#[cfg(test)]
mod tests {
    use super::HostWords;

    #[test]
    fn each_host_has_its_words_and_github_is_the_default() {
        assert_eq!(HostWords::of(Some("gitlab")).number(8), "!8");
        assert_eq!(HostWords::of(Some("github")).number(8), "#8");
        assert_eq!(HostWords::of(None).change, "pull request");
        assert_eq!(HostWords::of(Some("bitbucket")).name, "GitHub");
        assert_eq!(HostWords::of(Some("gitlab")).change_title, "Merge request");
    }
}
