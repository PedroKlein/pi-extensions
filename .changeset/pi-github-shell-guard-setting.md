---
"@pedro_klein/pi-github": minor
---

Add the `pi-github.shellMutationGuard` setting. Setting it to `false` in the agent directory's `settings.json` lets the model run `git push` and mutating `gh` commands from the shell. The guard stays on by default, and project settings cannot turn it off.
