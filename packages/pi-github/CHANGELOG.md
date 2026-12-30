# @pedro_klein/pi-github

## 0.3.0

### Minor Changes

- 8698c6b: Add the `pi-github.shellMutationGuard` setting. Setting it to `false` in the agent directory's `settings.json` lets the model run `git push` and mutating `gh` commands from the shell. The guard stays on by default, and project settings cannot turn it off.

## 0.2.0

### Minor Changes

- 7aea16f: Add structured GitHub checks, bounded pull request and issue interaction, and explicitly authorized commit-to-merge workflows with exact-head CI enforcement.
