# PR #20130 evidence assets (round 1)

Feature: `create_sub_session` optional `isolation: "worktree"`.

- `isolation-before-after.png` — conceptual before/after: shared-checkout collisions or cross-workspace ownership change vs. same-workspace detached worktrees at the parent HEAD.
- `isolation-evidence.png` — real local run on the PR's bundled daemon (disposable Git repo, isolated HOME/runtime, local mock model): `git worktree list`/`status`, both completion-mode results, and the rejection paths.

Referenced from the PR description via absolute `raw.githubusercontent.com` URLs.
