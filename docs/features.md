# Codex GitDock feature guide

[Back to README](../README.md) · **English** | [简体中文](./features.zh-CN.md)

New to GitDock? See the README to [install the plugin](../README.md#install-the-plugin) and [open GitDock](../README.md#open-gitdock).

## Review changes

Click a filename to preview its diff. Double-click or press **Enter** to maximize it and **Esc** to return to the list. Use **↑ / ↓** to browse files and **Space** to toggle a checkbox. Browsing does not change what you commit.

Group files by folder or module, or use changelists to separate tasks.

In unified or side-by-side view, press **Ctrl+F / ⌘F** to search or use the toolbar to jump between hunks. Click working-tree code to edit it. Saving does not stage your edits.

## Saved preferences

Open **Settings** in the top right to change the language, startup tab, file grouping, diff view, and history display. GitDock reopens the last tab by default. In History, switch between **Current Branch** and **All Branches** without changing the default. All Branches also includes history reachable from tags.

Choose the default branch update method under **Settings → Git**. Each update still requires confirmation, and a one-time choice does not change the default. Plugin updates stay under **About & updates** in the bottom right. A red dot indicates a new version.

Each worktree keeps its own update method, collapsed folders, and favorite branches. Commit message drafts are separate for each branch. Preferences and drafts are stored locally in plain text in `~/.config/git-dock/preferences.json`. Reopening the panel clears searches, filters, file selections, and Amend mode.

## Commit changes

- **Whole files:** Check files, enter a message, and click **Commit**. Unchecked staged changes stay staged.
- **Part of a file:** Check changes beside the line numbers in the diff. You can include whole files in the same commit.
- **Individual lines:** Right-click a file, choose **Stage hunks or lines**, stage the selected lines, then click **Commit staged versions**. Use this workflow when a file has both staged and unstaged changes.

Click the sparkle icon to generate a commit message with Codex. This sends selected paths and diffs to Codex, so exclude sensitive content first.

## Branches and history

Click the branch name at the top to find local branches, remote branches, and tags. Right-click a branch to compare or merge it. To set work aside, use **Shelve** to save a patch in the current worktree or **Stash** to use Git Stash.

**Roll back** discards selected changes without a backup. Newly added files stay on disk as untracked files.

Selecting a branch in **History** filters the log without switching branches. Browse commits and diffs with **↑ / ↓**. To cherry-pick several commits, use **Shift + ↑ / ↓** for a range or **Ctrl / ⌘**-click individual commits. To trace one file across renames, right-click it and choose **Show Git History**.

## Remote sync

**Fetch** refreshes remote references without changing your files. **Update** brings upstream changes into the current branch and defaults to fast-forward only. If conflicts arise, open **Resolve conflicts**, review and stage each result, then continue.

### Preview a push

Click **Push** or **Commit & Push** and check the remote and target branch. Select a commit to inspect its diff or the branch to see the combined diff.

**Selecting a commit only changes the preview.** Clicking **Confirm push** sends all commits on the current branch that the target branch lacks. **Discard preview** at the bottom left clears the preview without removing local commits.

## Background tasks

While a commit, update, or push runs, you can review diffs, draft a message, or work in another independent repository. Other writes to the same repository wait until the task finishes.

## Safeguards

- Filters hide checked files without deselecting them. Review hidden selections before committing.
- Amending or undoing a commit rewrites history. Use **Revert** for shared commits.
- Sessions in one worktree share files, the index, and the current branch. Use separate worktrees and branches to isolate tasks.

## Installation and maintenance

After installing or updating, start a new Codex session. If GitDock is missing or still shows the old version, restart Codex.

### Manual installation

```sh
codex plugin marketplace add kings1990/codex-gitdock --ref stable
codex plugin add git-dock@git-dock
```

### Offline installation

Extract the entire ZIP, including hidden files. From the `install/` folder, run `windows.cmd` on Windows, `macos.command` on macOS, or `sh linux.sh` on Linux.

### Update or uninstall

For the GitHub edition, follow the [update instructions](../README.md#update-the-plugin). For the offline edition, replace the files in the original folder and run `codex plugin add git-dock@git-dock-local`.

To uninstall the GitHub edition, run the commands below. For the offline edition, replace the marketplace name with `git-dock-local` in both commands, leaving the plugin name before `@` unchanged.

```sh
codex plugin remove git-dock@git-dock
codex plugin marketplace remove git-dock
```

## Troubleshooting

- **GitDock is missing:** Open the full tools list in the side panel of a local repository session and check that the plugin is enabled.
- **Session expired:** Click **Reconnect** or reopen GitDock in the same thread. Check Git status and history before retrying a commit or push.
- **Remote authentication failed:** Configure a Git credential helper or SSH agent in your terminal.

## Development

See the [contributing guide](../CONTRIBUTING.md) for test commands, branch conventions, and the release process.
