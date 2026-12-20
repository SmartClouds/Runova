//! Branches grouped and searched, renamed, made the default or deleted on the remote too, and the
//! project's worktrees made, merged and removed from the phone (E176).

mod common;

use common::{World, connected};
use runova_ffi::view::GitTab;
use serde_json::{Value, json};

fn state(changed: bool) -> Value {
    json!({
        "isRepo": true,
        "branch": "feat/cart",
        "detached": false,
        "upstream": "origin/feat/cart",
        "ahead": 0,
        "behind": 0,
        "hasRemote": true,
        "operation": null,
        "conflicts": [],
        "staged": [],
        "unstaged": if changed { json!([{"path": "a.ts", "status": "M"}]) } else { json!([]) },
        "untracked": [],
        "untrackedTruncated": false,
    })
}

fn branches() -> Value {
    json!([
        {"name": "feat/cart", "current": true, "local": true, "remote": true, "default": false,
         "upstream": "origin/feat/cart", "ahead": 2, "behind": 0, "gone": false},
        {"name": "fix/old", "current": false, "local": true, "remote": false, "default": false,
         "upstream": "origin/fix/old", "ahead": 0, "behind": 0, "gone": true},
        {"name": "fix/tax", "current": false, "local": true, "remote": false, "default": false,
         "worktree": "shop-fix-tax"},
        {"name": "main", "current": false, "local": true, "remote": true, "default": true,
         "upstream": "origin/main", "ahead": 0, "behind": 3, "gone": false},
        {"name": "release", "current": false, "local": false, "remote": true, "default": false},
    ])
}

fn worktrees() -> Value {
    json!([
        {"id": "w1", "folder": "shop-fix-tax", "branch": "fix/tax", "base": "main",
         "missing": false, "locked": false, "changes": 2, "ahead": 3, "behind": 1,
         "merged": false, "unpushed": null},
        {"id": "w2", "folder": "shop-spike", "branch": "spike", "base": "main",
         "missing": true, "locked": false},
    ])
}

async fn in_project(changed: bool) -> World {
    let world = connected().await;
    world.computer.answer("git.state", state(changed));
    world.computer.answer("git.branches", branches());
    world.computer.answer("git.stashes", json!([]));
    world.computer.answer("git.worktrees", worktrees());
    world
        .computer
        .answer("git.checkout", json!({"ok": true, "message": "Switched."}));
    world.engine.select_project(Some("p1".into()));
    world
        .until(|v| v.selected_project.is_some(), "project")
        .await;
    world.engine.load_git();
    world.until(|v| v.git.state.is_some(), "the state").await;
    world
}

async fn branches_tab(world: &World) {
    world.engine.git_show_tab(GitTab::Branches);
    world
        .until(
            |v| !v.git.branch_groups.is_empty() && v.git.worktrees.len() == 2,
            "the branches and worktrees",
        )
        .await;
}

async fn sent(world: &World, method: &str, count: usize) -> Vec<Option<Value>> {
    world
        .until(
            |_| world.computer.params_of(method).len() >= count,
            "the call",
        )
        .await;
    world.computer.params_of(method)
}

async fn asked(world: &World) -> runova_ffi::view::ConfirmView {
    world.until(|v| v.confirm.is_some(), "a question").await;
    world.latest().unwrap().confirm.unwrap()
}

fn group_names(world: &World) -> Vec<(String, Vec<String>)> {
    world
        .latest()
        .unwrap()
        .git
        .branch_groups
        .into_iter()
        .map(|g| (g.title, g.branches.into_iter().map(|b| b.name).collect()))
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn branches_are_pinned_then_grouped_by_where_they_are() {
    let world = in_project(false).await;
    branches_tab(&world).await;

    assert_eq!(
        group_names(&world),
        vec![
            (
                "Pinned".to_owned(),
                vec!["feat/cart".to_owned(), "main".to_owned()]
            ),
            (
                "On this computer".to_owned(),
                vec!["fix/old".to_owned(), "fix/tax".to_owned()]
            ),
            ("Only on the remote".to_owned(), vec!["release".to_owned()]),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn each_branch_says_how_it_stands_against_the_remote() {
    let world = in_project(false).await;
    branches_tab(&world).await;

    let view = world.latest().unwrap();
    let detail = |name: &str| {
        view.git
            .branches
            .iter()
            .find(|b| b.name == name)
            .unwrap()
            .detail
            .clone()
    };
    assert_eq!(detail("feat/cart"), "origin/feat/cart · 2 to push");
    assert_eq!(detail("main"), "origin/main · 3 to pull");
    assert_eq!(detail("fix/old"), "origin/fix/old was deleted");
    assert_eq!(
        detail("fix/tax"),
        "Open in shop-fix-tax · Only on this computer"
    );
    assert_eq!(detail("release"), "Only on the remote");
    let main = view.git.branches.iter().find(|b| b.name == "main").unwrap();
    assert!(main.is_default);
    assert_eq!(main.behind, 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_narrows_every_group() {
    let world = in_project(false).await;
    branches_tab(&world).await;

    world.engine.git_search_branches("FIX".into());
    world
        .until(|v| v.git.branch_query == "FIX", "the search")
        .await;
    assert_eq!(
        group_names(&world),
        vec![(
            "On this computer".to_owned(),
            vec!["fix/old".to_owned(), "fix/tax".to_owned()]
        )]
    );

    world.engine.git_search_branches("nothing like it".into());
    world
        .until(|v| v.git.branch_groups.is_empty(), "no match")
        .await;
    // The full list stays for the other places that pick a branch.
    assert_eq!(world.latest().unwrap().git.branches.len(), 5);
}

#[tokio::test(flavor = "multi_thread")]
async fn switching_with_changes_asks_first() {
    let world = in_project(true).await;

    world.engine.git_checkout("main".into());
    let question = asked(&world).await;
    assert_eq!(question.title, "Switch to main?");
    assert_eq!(
        question.detail,
        "Your 1 changed file comes along. If one of them clashes with main, git stops and nothing moves."
    );
    assert!(!question.danger);
    assert!(world.computer.params_of("git.checkout").is_empty());

    world.engine.confirm();
    let params = sent(&world, "git.checkout", 1).await;
    assert_eq!(params[0], Some(json!({"projectId": "p1", "name": "main"})));
}

#[tokio::test(flavor = "multi_thread")]
async fn switching_a_clean_tree_goes_straight_ahead() {
    let world = in_project(false).await;

    world.engine.git_checkout("main".into());

    let params = sent(&world, "git.checkout", 1).await;
    assert_eq!(params[0], Some(json!({"projectId": "p1", "name": "main"})));
    assert!(world.latest().unwrap().confirm.is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unmerged_branch_can_still_be_deleted_by_force() {
    let world = in_project(false).await;
    world.computer.answer(
        "git.deleteBranch",
        json!({"ok": false, "message": "not fully merged", "reason": "unmerged"}),
    );

    world.engine.git_delete_branch("fix/old".into(), false);
    let question = asked(&world).await;
    assert_eq!(question.title, "Delete fix/old?");
    assert!(question.danger);
    world.engine.confirm();

    let first = sent(&world, "git.deleteBranch", 1).await;
    assert_eq!(
        first[0],
        Some(json!({"projectId": "p1", "name": "fix/old", "deleteRemote": false}))
    );
    world
        .until(
            |v| {
                v.confirm
                    .as_ref()
                    .is_some_and(|c| c.title == "Delete fix/old anyway?")
            },
            "the second question",
        )
        .await;
    let again = world.latest().unwrap().confirm.unwrap();
    assert_eq!(
        again.detail,
        "fix/old has commits that are on no other branch. They are lost with it."
    );
    world.computer.answer(
        "git.deleteBranch",
        json!({"ok": true, "message": "Deleted."}),
    );
    world.engine.confirm();

    let second = sent(&world, "git.deleteBranch", 2).await;
    assert_eq!(
        second[1],
        Some(json!({"projectId": "p1", "name": "fix/old", "deleteRemote": false, "force": true}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_branch_can_go_from_the_remote_too() {
    let world = in_project(false).await;
    world.computer.answer(
        "git.deleteBranch",
        json!({"ok": true, "message": "Deleted."}),
    );

    world.engine.git_delete_branch("feat/cart".into(), true);
    let question = asked(&world).await;
    assert_eq!(
        question.detail,
        "feat/cart is deleted on this computer and on the remote, for everyone."
    );
    world.engine.confirm();

    let params = sent(&world, "git.deleteBranch", 1).await;
    assert_eq!(
        params[0],
        Some(json!({"projectId": "p1", "name": "feat/cart", "deleteRemote": true}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_branch_is_renamed_with_a_clean_name() {
    let world = in_project(false).await;
    world.computer.answer(
        "git.renameBranch",
        json!({"ok": true, "message": "Renamed."}),
    );

    world
        .engine
        .git_rename_branch("fix/tax".into(), "   ".into(), false);
    world.until(|v| v.error.is_some(), "the refusal").await;
    assert_eq!(
        world.latest().unwrap().error.as_deref(),
        Some("Give the branch a name.")
    );

    world
        .engine
        .git_rename_branch("fix/tax".into(), " fix/vat ".into(), true);
    let params = sent(&world, "git.renameBranch", 1).await;
    assert_eq!(
        params[0],
        Some(json!({"projectId": "p1", "name": "fix/tax", "to": "fix/vat", "updateRemote": true}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn the_default_branch_changes_only_after_asking() {
    let world = in_project(false).await;
    world.computer.answer(
        "git.setDefaultBranch",
        json!({"ok": true, "message": "Done."}),
    );

    world.engine.git_set_default_branch("release".into());
    let question = asked(&world).await;
    assert_eq!(question.title, "Make release the default branch?");
    assert!(question.danger);
    world.engine.confirm();

    let params = sent(&world, "git.setDefaultBranch", 1).await;
    assert_eq!(
        params[0],
        Some(json!({"projectId": "p1", "name": "release"}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn worktrees_show_how_far_along_they_are() {
    let world = in_project(false).await;
    branches_tab(&world).await;

    let view = world.latest().unwrap();
    let rows: Vec<(&str, &str, &str, bool)> = view
        .git
        .worktrees
        .iter()
        .map(|w| {
            (
                w.folder.as_str(),
                w.title.as_str(),
                w.detail.as_str(),
                w.can_merge,
            )
        })
        .collect();
    assert_eq!(
        rows,
        vec![
            (
                "shop-fix-tax",
                "fix/tax",
                "2 changes · 3 ahead of main · 1 behind",
                true
            ),
            ("shop-spike", "spike", "Its folder is gone", false),
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worktree_is_made_on_a_branch_that_is_there_or_a_new_one() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    world.computer.answer(
        "git.worktreeCreate",
        json!({"ok": true, "message": "Made shop-feat-new on feat/new."}),
    );

    world.engine.git_create_worktree("fix/old".into(), None);
    world
        .engine
        .git_create_worktree(" feat/new ".into(), Some("main".into()));

    // The two go out together, so they may reach the computer in either order.
    let params = sent(&world, "git.worktreeCreate", 2).await;
    assert!(params.contains(&Some(
        json!({"projectId": "p1", "branch": "fix/old", "mode": "existing"})
    )));
    assert!(params.contains(&Some(
        json!({"projectId": "p1", "branch": "feat/new", "mode": "new", "base": "main"})
    )));
    world
        .until(
            |v| v.notice.as_deref() == Some("Made shop-feat-new on feat/new."),
            "the notice",
        )
        .await;
    // The list is read again, so the new one shows.
    sent(&world, "git.worktrees", 2).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn removing_a_worktree_says_what_goes_with_it() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    world.computer.answer(
        "git.worktreeRemovePreflight",
        json!({"branch": "fix/tax", "base": "main", "missing": false, "changes": 4,
               "ahead": 2, "unpushed": 2, "merged": false}),
    );
    world.computer.answer(
        "git.worktreeRemove",
        json!({"ok": true, "message": "Removed the worktree for fix/tax."}),
    );

    world.engine.git_remove_worktree("w1".into(), true);
    let question = asked(&world).await;
    assert_eq!(question.title, "Remove shop-fix-tax?");
    assert_eq!(
        question.detail,
        "4 uncommitted changes are thrown away. 2 commits are not on main yet, and the branch fix/tax goes too, so they are lost."
    );
    assert!(question.danger);
    world.engine.confirm();

    let params = sent(&world, "git.worktreeRemove", 1).await;
    assert_eq!(
        params[0],
        Some(json!({"projectId": "p1", "id": "w1", "force": true, "deleteBranch": true}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merged_worktree_goes_without_much_to_say() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    world.computer.answer(
        "git.worktreeRemovePreflight",
        json!({"branch": "fix/tax", "base": "main", "missing": false, "changes": 0,
               "ahead": 0, "unpushed": null, "merged": true}),
    );

    world.engine.git_remove_worktree("w1".into(), false);
    let question = asked(&world).await;
    assert_eq!(
        question.detail,
        "Its folder is deleted. The branch fix/tax stays."
    );
    world.computer.answer(
        "git.worktreeRemove",
        json!({"ok": true, "message": "Removed."}),
    );
    world.engine.confirm();
    let params = sent(&world, "git.worktreeRemove", 1).await;
    assert_eq!(
        params[0],
        Some(json!({"projectId": "p1", "id": "w1", "force": false, "deleteBranch": false}))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_merge_is_checked_before_it_is_offered() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    world.computer.answer(
        "git.worktreeMergePreflight",
        json!({"ok": false, "blocker": "main-not-on-base", "current": "dev"}),
    );

    world.engine.git_merge_worktree("w1".into());
    world.until(|v| v.error.is_some(), "the refusal").await;
    assert_eq!(
        world.latest().unwrap().error.as_deref(),
        Some("Switch the main checkout to main first. It is on dev.")
    );
    assert!(world.latest().unwrap().confirm.is_none());

    world
        .computer
        .answer("git.worktreeMergePreflight", json!({"ok": true}));
    world.computer.answer(
        "git.worktreeMerge",
        json!({"ok": false, "message": "The merge was backed out. These files clashed: a.ts.",
               "conflicts": ["a.ts"]}),
    );
    world.engine.git_merge_worktree("w1".into());
    let question = asked(&world).await;
    assert_eq!(question.title, "Merge fix/tax into main?");
    world.engine.confirm();
    sent(&world, "git.worktreeMerge", 1).await;
    world
        .until(
            |v| v.error.as_deref() == Some("The merge was backed out. These files clashed: a.ts."),
            "the clash",
        )
        .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn each_merge_blocker_has_its_own_words() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    let cases = [
        (
            json!({"ok": false, "blocker": "worktree-dirty", "changes": 3}),
            "Commit or stash the 3 changes in shop-fix-tax first.",
        ),
        (
            json!({"ok": false, "blocker": "main-dirty", "changes": 1}),
            "Commit or stash the 1 change in the main checkout first.",
        ),
        (
            json!({"ok": false, "blocker": "nothing-to-merge"}),
            "fix/tax has nothing that main does not have already.",
        ),
    ];
    for (answer, words) in cases {
        world.computer.answer("git.worktreeMergePreflight", answer);
        world.engine.git_merge_worktree("w1".into());
        world
            .until(|v| v.error.as_deref() == Some(words), words)
            .await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_worktree_catches_up_and_lost_ones_are_cleared() {
    let world = in_project(false).await;
    branches_tab(&world).await;
    world.computer.answer(
        "git.worktreeMergeBaseIn",
        json!({"ok": true, "message": "Brought main in.", "conflicts": []}),
    );
    world.computer.answer(
        "git.worktreePrune",
        json!({"ok": true, "message": "Cleared worktrees whose folders are gone."}),
    );

    world.engine.git_update_worktree("w1".into());
    let params = sent(&world, "git.worktreeMergeBaseIn", 1).await;
    assert_eq!(params[0], Some(json!({"projectId": "p1", "id": "w1"})));

    world.engine.git_prune_worktrees();
    let params = sent(&world, "git.worktreePrune", 1).await;
    assert_eq!(params[0], Some(json!({"projectId": "p1"})));
}
