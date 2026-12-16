---
name: git-dock
description: Open GitDock in Codex to select files for a commit, view the commit graph, or browse branches.
---

# GitDock

Call `open_git_dock` once with `{}` only in a trusted local session for the requested repository. The tool response alone does not confirm the panel is visible.

Leave Git operations and panel controls to the user. Never call `git_dock_ui`, read panel credentials, or open an external browser.
