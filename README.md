**English** · [简体中文](./README.zh-CN.md)

![Git](./plugins/git-dock/ui/mark.svg)

# Codex GitDock

![Windows, macOS, Linux](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-366bdd?style=flat-square) ![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-328353?style=flat-square) ![Git 2.37+](https://img.shields.io/badge/Git-2.37%2B-e44c30?style=flat-square) [![MIT License](https://img.shields.io/badge/License-MIT-366bdd?style=flat-square)](./LICENSE)

Review diffs, split commits by line, and preview pushes in the Codex side panel.

[Install the plugin](#install-the-plugin) · [Update the plugin](#update-the-plugin) · [Open GitDock](#open-gitdock) · [Features](#features) · [User guide](./docs/features.md) · [Troubleshooting](./docs/features.md#troubleshooting)

![GitDock demo](./screenshot/getstarted.gif)

## Install the plugin

**Requirements:** Node.js 20+, npm, Git 2.37+ (Git for Windows on Windows), a Codex CLI with Git marketplace support, and a Codex desktop client with MCP App tabs.

```sh
npx github:kings1990/codex-gitdock
```

[Manual installation](./docs/features.md#manual-installation) · [Offline installation (ZIP)](./docs/features.md#offline-installation)

## Update the plugin

Select **About & updates → Update now** at the bottom of the panel or rerun:

```sh
npx github:kings1990/codex-gitdock
```

Start a new Codex session. If the old version still appears, restart Codex.

[Update an offline installation](./docs/features.md#update-or-uninstall)

## Open GitDock

In the Codex desktop app, start a new session for a trusted local Git repository.

- **Chat (recommended):** Send `open @GitDock` in the conversation.
- **Manually:** In the upper right, select **Side panel → + → GitDock**.

## Features

- **[Review changes](./docs/features.md#review-changes)** — Switch between unified and side-by-side diffs, search within a file, and jump between hunks.
- **[Split commits](./docs/features.md#commit-changes)** — Select whole files or stage individual hunks and lines. Unrelated edits stay in your working tree.
- **[Explore history](./docs/features.md#branches-and-history)** — Browse the commit graph, trace a file across renames, and compare branches.
- **[Preview a push](./docs/features.md#preview-a-push)** — Check the remote name, target branch, outgoing commits, and combined diff before pushing.
- **[Keep working](./docs/features.md#background-tasks)** — While a Git operation runs in the background, review diffs, draft the next commit, or work in another independent repository.

## License

Codex GitDock is licensed under the [MIT License](./LICENSE).

---

[Update or uninstall](./docs/features.md#update-or-uninstall) · [Safeguards](./docs/features.md#safeguards) · [Development](./docs/features.md#development) · [Branch and release policy](./CONTRIBUTING.md)
