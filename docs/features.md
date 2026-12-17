# Codex GitDock feature guide

[Back to README](../README.md) · **English** | [简体中文](./features.zh-CN.md)

- **Get started:** [Installation](#installation) · [Panel controls](#panel-controls) · [Repositories and worktrees](#repositories-and-worktrees)
- **Everyday tasks:** [Review changes](#review-changes) · [Commit changes](#commit-changes) · [Branches and history](#branches-and-history) · [Remote sync](#remote-sync) · [Resolve conflicts](#resolve-conflicts) · [Save and restore changes](#save-and-restore-changes)
- **Reference:** [Safeguards](#safeguards) · [Troubleshooting](#troubleshooting) · [Development](#development)

## Installation

### Install and open GitDock

The plugin requires Node.js 20+, npm, Git 2.37+, and a Codex CLI with local plugin support. Use the same Codex configuration directory in the terminal and desktop app. The desktop app needs Node.js and Git on its PATH, plus `codex` for in-panel updates and commit message generation.

#### Install from GitHub (recommended)

Use a Codex CLI with Git marketplace support (tested on 0.172.0). If you installed GitDock from a ZIP, [uninstall the local edition](#update-or-uninstall) first.

```sh
npx github:kings1990/codex-gitdock
```

`npx` fetches the installer from GitHub. Codex installs the plugin from the `stable` branch. Run the same command again to update GitDock and see the installed version. If npm prompts for confirmation, check the repository name. If PowerShell blocks `npx`, use `npx.cmd`.

#### Manual installation

To install directly with Codex CLI:

```sh
codex plugin marketplace add kings1990/codex-gitdock --ref stable
codex plugin add git-dock@git-dock
codex plugin list --marketplace git-dock
```

#### Offline installation

1. Use the same ZIP on all three systems. Extract the entire archive, including the hidden `.agents`, `.codex-plugin`, and `.mcp.json` entries. No `npm install` is needed.
2. Choose one installation method in the GitDock folder:
   - **Windows**: Install Git for Windows. Double-click `install/windows.cmd` or run `npm.cmd run install:codex` in PowerShell or Command Prompt. For a native Windows client, use Windows tools and a Windows checkout, not a WSL-only installation.
   - **Linux**: Run `sh ./install/linux.sh` or `npm run install:codex`.
   - **macOS**: Double-click `install/macos.command` or run `npm run install:codex`.
3. Run `codex plugin list --marketplace git-dock-local` to check that GitDock is installed and enabled.

#### Open GitDock

In a Codex desktop client with MCP App tabs, start a new session for a trusted local Git repository.

- **Chat (recommended):** Send `open GitDock` in the conversation.
- **Manually:** Click the split-pane icon in the upper right, then choose **Side panel → + (New tab) → GitDock**.

If GitDock isn’t in the shortcuts, expand the full tools list. Pin GitDock if your client supports it. The installer doesn’t open the panel.

When you return to an earlier thread, GitDock automatically tries to reconnect once if the panel session has expired. If that fails, click **Reconnect** or send `open GitDock` again in the same thread. If a repository list appears, check the path before selecting it again. Reconnecting reloads the working tree without retrying commits or pushes.

### Update or uninstall

**GitHub stable**: Save edits, let Git tasks finish and resolve any merge conflicts. Run `npx github:kings1990/codex-gitdock` or select **About & updates → Update now** at the bottom of the panel. Open a new session after updating. Restart Codex if the old version persists.

GitDock checks on panel startup and every 24 hours while open. The last result, check preference and skipped version are stored in `CODEX_HOME/git-dock/updates.json`. Checks only request this plugin’s release metadata from GitHub’s public API, not your workspace path or Git data. Network failures do not block the panel. You can disable automatic checks or check manually at any time.

A red dot indicates a new release. You can review the notes or skip notifications for that version. GitDock never silently installs updates or restarts the client.

If an install fails, check `codex plugin list --marketplace git-dock --json`. GitDock attempts to restore an evicted old cache and retains `CODEX_HOME/git-dock/backup-*` if recovery fails. To update manually after checking the source, run `codex plugin marketplace upgrade git-dock`. That command can replace the installed plugin. To uninstall the GitHub edition:

```sh
codex plugin remove git-dock@git-dock
codex plugin marketplace remove git-dock
```

**Local ZIP** installations do not check online. If the local GitDock marketplace is already registered at the same path, update the source files there and refresh the plugin cache:

```sh
codex plugin add git-dock@git-dock-local
```

Open GitDock in a new local project session.

To uninstall the ZIP edition and remove the local marketplace, run the following commands. They leave the source folder and your Git worktrees intact.

```sh
codex plugin remove git-dock@git-dock-local
codex plugin marketplace remove git-dock-local
```

## Panel controls

Hover over an icon or focus it with Tab to see its tooltip. Press Esc to dismiss it. Confirmation dialogs spell out the action. Wide panels show navigation labels. In a narrow panel, click a file to read its diff and press Esc to return. Colors follow the host or system theme.

| Location | Controls, left to right |
| --- | --- |
| Top left | Commit, Shelf, Stash, History |
| Top right | Refresh, Fetch, Update, Push |
| Above the file tree | Create a changelist, Move, Shelve, Stash, Roll back |
| Bottom of the file tree | Expand or collapse the commit area, Commit staged versions (only when eligible staged files exist) |
| Below the commit message | Amend, Recent commit messages, Codex, Commit, Commit & Push |

Use the globe in the status bar to switch between English and Simplified Chinese. By default, GitDock uses the Codex locale, then the system’s preferred language, then English. If the host blocks local storage, the choice lasts only for the current tab. Switching languages leaves filenames, changelist names, commit messages, and Git output untouched.

When you copy paths, commit IDs, or error messages, GitDock tries the system clipboard first, then the browser. It uses `pbcopy` on macOS and PowerShell’s `Set-Clipboard` on Windows. On Linux, install `wl-copy` (Wayland) or `xclip` (X11) for system clipboard support. If both methods fail, press **Ctrl+C** (**⌘C** on macOS) to copy the selected text.

## Repositories and worktrees

GitDock finds the repository root from the directory where Codex starts the MCP server. It stays in the current worktree and never guesses a path from chat messages, project names, or recent activity. Check the path in the status bar and the branch at the top before writing.

**Two sessions in the same directory share files, the index, and the current branch.** Use separate worktrees and branches to isolate tasks. GitDock blocks concurrent writes across panels that share Git metadata. Other Git clients don’t observe this lock.

### Switch between related repositories

Repositories are independent by default. To switch between a frontend and backend in one tab, add their absolute root paths to the same group in `~/.config/git-dock/groups.json`. Use `git rev-parse --show-toplevel` to find each root. A root may belong to only one group. On Windows, use `%USERPROFILE%\.config\git-dock\groups.json` and paths such as `"C:/Projects/api"` in JSON.

```json
[
  ["/path/to/api", "/path/to/web"],
  ["/path/to/another-project", "/path/to/another-ui"]
]
```

Reopen the panel and click the repository name in the upper left to switch. Grouping doesn’t combine commits, branches, or pushes. GitDock won’t add other worktrees automatically.

Use **Manage worktrees** in the status bar to open a registered worktree. Switch back at the top left. This does not change the session directory. Removal requires typing the full path and keeps the branch. Only clean linked branch worktrees outside the original group are eligible. Current, locked, dirty, or in-progress worktrees and those with untracked files, ignored files, or shelves cannot be removed.

GitDock automatically saves commit messages locally per worktree and branch. Clearing the field or committing successfully removes the draft, but edits made during a commit are kept. Drafts survive reloads only on the same origin when the host allows local storage. Otherwise they stay in the current panel. File contents and selections are not persisted. Avoid entering sensitive messages on shared devices.

### Why am I asked to choose a repository?

The host didn’t specify a repository. A standalone extension session starting at `/` lists only explicitly configured repositories. Other non-repository directories list only configured direct children. GitDock won’t open candidates or write to them before you choose. Check the full path first: the tab is then limited to that group.

If there are no candidates, open GitDock from a local session in the repository itself. You don’t need to initialize the parent directory or split the project.

## Review changes

Click a filename to preview its diff. Only the checkboxes select files for a commit. Search by path and select files individually or by group. The selection total counts files eligible for a whole-file commit; partially staged and read-only files are counted separately. Focus a filename and use ↑ / ↓ to browse and Space to toggle selection. Move, Shelve, Stash, and Roll back above the tree apply only to checked files matching the filter. Clear the filter to see all checked files.

Choose a unified or side-by-side diff to see line numbers and addition/deletion counts. You can also copy the file’s absolute path. Previews stop at 3,500 lines or 240,000 characters, whichever comes first. **A whole-file commit still includes the entire file.**

**Edit in place.** Click working-tree code or focus the diff and press **Enter** to edit the full file. If there are no working-tree lines to click, as in an empty file, use **Edit working tree file** in the toolbar. Deleted lines in unified view, the left side of a split view, the index, and history are read-only. For partially staged files, choose Unstaged or All changes first. Opening the editor keeps the Git preview’s changed lines, counts, and selections. The diff updates by line as you type. Unsaved edits cannot be selected for commit. Undoing back to the saved text restores the original Git ranges. **⌘S / Ctrl+S** or **Save** writes only to the working tree, without staging or committing.

Editing requires an untruncated preview and regular UTF-8 text (up to 512 KiB per side). GitDock preserves the BOM and LF or CRLF line endings. Mixed line endings, links, and binary files are unsupported. Switching files or leaving the editor prompts before discarding unsaved changes. If the file has changed on disk, saving stops and keeps your edits open. Copy what you need before leaving the editor. Save before closing the panel.

Replacement lines highlight the changed text. The diff toolbar lets you wrap lines, synchronize horizontal scrolling in side-by-side view, and move between hunks or files. Double-click the filename or use the maximize button to focus on a diff. Esc closes search before exiting the focused view. Returning to the window preserves the search and reading position for unchanged files.

In a working tree or history diff, click the magnifying glass or press **Ctrl+F** (**⌘F** on macOS) to search the current file’s preview. Search checks code one line at a time, without line numbers or Git prefixes. You can match case, whole words, or a regular expression. Press **Enter** or **Shift+Enter** to jump to the next or previous match, and **Esc** to close search and clear highlights. Side-by-side view highlights shared context on both sides but counts it only once.

### Groups and changelists

- By default, the flat list shows each filename followed by its directory in light gray. Under **Changes → Grouping and display**, enable **Folders**, **Modules**, or both. Each module uses the nearest directory containing a `pom.xml`; GitDock doesn’t run Maven. Changes take effect immediately. Press Esc or click outside to close the menu.
- **Ignored files** is off by default. When enabled, GitDock lists up to 2,000 ignored paths on demand, collapsing directories. It doesn’t read their contents or include them in selections or commits.
- Create an empty changelist or right-click a file and choose **Move to changelist**. You can also select files and click **Move** to use a new list, an existing list, or the default group. Editing or deleting a list doesn’t delete files.

For example, put a permissions fix and a code generator change in separate lists, then commit each list independently. Changelists don’t stage files. Naming one `ignore` won’t make Git ignore its contents. GitDock saves changelists per worktree. Files stay on their lists across sessions, branch switches, and restarts until you move them or delete the list. GitDock doesn’t read or write IDEA settings.

### File context menu

Right-click a file in **Commit → Changes**, or focus its name and press Shift+F10. Right-clicking an unchecked file targets only that file. For a checked file, batch actions target **checked files matching the current filter**. The main Commit button still includes hidden selections. Review the paths in the confirmation dialog.

- **Show Git History** follows the clicked file through HEAD history, using Git’s rename detection. Click a commit to locate the file and its diff. Click × in the path bar or choose a ref on the left to clear the filter.
- **Add to VCS** stages untracked files without committing. **Unstage** changes only the index. With a mixed selection, each action affects only eligible files and lists the paths before a batch operation.
- **Delete…** moves files to the system trash after confirmation, without changing the index. Tracked files appear as pending deletions. Unstage staged files first. Already deleted or read-only files are ineligible. GitDock uses the macOS Trash or Linux `gio trash`. On Windows, use File Explorer instead: the panel doesn’t yet support the Recycle Bin. GitDock never falls back to permanent deletion. If a batch stops partway through, check both the worktree and the trash.
- **Copy file path** copies absolute paths in the current worktree, one per line.
- **Commit Files…** selects the files and focuses the message field without committing. The menu also lets you organize changelists, roll back, shelve, stash, and refresh.

Press Esc or click outside to dismiss the menu. Right-clicking a folder, group heading, or empty space closes the menu without opening the default context menu.

## Commit changes

### Commit whole files

Checking the first file expands the commit area without moving focus away from the tree. Clearing the selection collapses it and keeps your draft. Click the **Commit** bar at the bottom of the tree to expand or collapse it at any time.

Enter a message and click **Commit** or press ⌘ Enter / Ctrl Enter to commit the checked changes locally. If a filter hides checked files or the previous commit failed, GitDock first lists all checked files for review. Expand a path to inspect its diff.

Check **Amend** to amend the last commit. Click the clock icon beside it to reuse a message from the last 20 commits. If there is a draft, choose to replace it, append to it, or cancel.

Checking a file selects its entire working copy. Unrelated staged changes stay staged. Staged renames detected by Git show both paths. With no filter, a file checkbox selects the pair. Verify both paths before committing. If a file has both staged and unstaged changes, use the staged workflow below.

### Generate a commit message with Codex

Check files or individual changes and click the sparkle icon (**Generate commit message with Codex**) below the message. Generation starts immediately, including checked files hidden by filters. Hover over the icon to see the counts. For large changes, GitDock automatically analyzes batches in the background and combines them into one subject without changing your selection.

GitDock uses your signed-in `codex exec` to send checked paths and diffs to Codex. Whole-file diffs include context; very large diffs are sampled. For partial selections, only checked additions and deletions are sent. Do not select changes containing secrets. Generation runs in a separate ephemeral, read-only session without your `config.toml`. It does not send your draft, stage files, commit, or push.

The Conventional Commits subject follows the panel language. It fills an empty field automatically. If you already have a draft or type while waiting, preview the suggestion and choose whether to replace the draft or dismiss it. Click the sparkle again to regenerate. This feature is for new commits, not amendments.

### Commit only part of a file

**Check changes in the diff.** Click a filename, check the changes beside the line numbers, enter a message, and click **Commit** in the main panel. Both unified and split views group consecutive additions and deletions into one change, so a replacement includes both the old and new lines. You can also check the whole file and then uncheck changes to leave out.

A dash in the file or group checkbox indicates a partial selection. Combine changes across files with whole files in one commit. When a scope review is required, expand a partially selected file to see only the selected changes. Checking a box does not stage anything. Unselected changes keep their staging status. If the file changes, select again.

**To split a continuous change into individual lines, or work with both staged and unstaged edits in one file:**

1. Right-click a single file in **Changes** and choose **Stage hunks or lines**. Select an `@@` header for the whole hunk, or check individual additions and deletions. For a replacement, usually select both the removed and added lines. On eligible diffs, use the button beside a hunk to preselect it for staging or unstaging, then review and confirm.
2. Click **Stage selected lines**. To undo staging, switch to **Unstage selected lines** in the same window.
3. Open **Commit staged versions**. If the tree has any checked paths, only the eligible staged versions among them are preselected. Otherwise all eligible staged files are checked. Review before committing.

For unstaged text edits or untracked text, choose **Commit selected lines** in the line picker. Check the index after a failure. For tracked text with only unstaged edits, **Back up and roll back selected lines** saves a patch on the Shelf. To reapply that patch directly, leave the resulting file unchanged.

Unselected staged changes and unstaged edits on disk stay intact. After a failed commit, the retry dialog keeps its message and reselects only previously checked files whose versions haven’t changed. A new draft in the main panel is unaffected.

Partial staging requires a complete preview of added or modified UTF-8 text. It doesn’t support binary files, whole-file deletions, mode changes, or truncated patches. For mixed changes, switch between staged, unstaged, and combined views. Before the first commit, the combined view compares the working tree to the empty tree. Stash previews also separate staged and unstaged changes.

### Background tasks

Fetch, update, branch switching, merge, commit, and push run in the background. The status bar shows the repository, operation, and elapsed time. Other writes and repeated refreshes for that repository are disabled until the task finishes. You can still read diffs, search history, select files, draft a message, or work in another independent repository. The panel refreshes automatically and keeps drafts separate by repository and branch.

Browse branches, history, and comparisons while tasks run. **Tasks and Git commands** in the status bar lists the last 40 tasks, command names, timings, and results without command arguments. Cancellation is available only during safe phases, never during an actual merge, rebase, commit, or push. Already fetched refs may remain. Shortcuts: Ctrl/⌘ K for the composer, Ctrl/⌘ Shift K for push, Ctrl/⌘ T for update, Alt 9 for history, Alt B for branches. The host may reserve some shortcuts.

If updating, switching, or merging could overwrite local changes, GitDock stops for confirmation. If you’ve started another interaction or switched repositories, it won’t interrupt you. In the original repository, use the banner to review the changes or dismiss the prompt.

**Commit & Push** uses the same scope checks as **Commit**. After a successful commit it checks the remote and opens the preview. Nothing is pushed until you click **Confirm push**.

After a regular **Commit**, a blue dot on **Push** indicates outgoing commits on the current branch. Hover to see the count and default push destination. GitDock recalculates the count when you switch branches or reopen the panel, using local tracking data without contacting the remote. For a new branch with no corresponding remote-tracking ref, only commits not reachable from any known remote branch count.

Closing the preview does not stop the remote check. Return to the original repository and branch and click **Push** to check progress or reopen a valid preview. An orange exclamation mark means the check or push failed. Expand the destination details to **Discard preview**. The blue dot remains if there are still outgoing commits.

If the current upstream rejects the push, choose **Update and preview again** in the push dialog. Resolve any conflicts, review the destination, and click **Confirm push**. GitDock never force pushes.

### Amend, undo, or revert

Check **Amend** in the composer to load the last commit message. Review the commit ID and selection, then click **Confirm amend**. Leave all files unchecked to change only the message, or include selected files or parts of files. Hidden selections and retries require a scope review. **Amend & Push** opens a push preview after amending. Unchecking Amend or completing the amend restores your regular draft.

In **History**, right-click the latest commit on the current branch and choose **Amend last commit** or **Undo last commit and keep changes**. Undo uses `git reset --soft` to move to the first parent, keeping your files on disk and leaving the changes staged. Handle any existing staged changes first. You can’t undo the initial commit.

Both actions rewrite local history and require confirmation. GitDock checks local remote-tracking refs, which can’t prove a commit was never shared. Fetch first. For a shared commit, use **Revert** to create a new inverse commit. **Roll back** affects working files, not commit history.

## Branches and history

### Find and switch branches

Click the branch name at the top to browse recent branches, local branches, remote branches, and tags. Names are grouped into folders at each `/`. Searching names or upstreams expands matches. Clearing the search restores the previous layout.

- **Recent** shows up to six other local branches that still exist, drawn from the last 100 HEAD reflog entries in the current worktree. If there are none, the local branch group opens instead.
- Click a star to toggle a favorite. Favorites appear first within their folder. They’re stored per worktree, or only in the current panel if the host blocks local storage.
- Select a branch to view its history or switch to it. If exactly one local branch tracks a remote branch, GitDock switches to it. Otherwise, it tries to set up tracking. Tags open history only. The button next to search creates a branch from HEAD and keeps local edits.

You can switch with unrelated changes. GitDock stops and lists affected paths if a switch might overwrite a file or an unstaged local deletion overlaps incoming changes. Canceling neither stashes nor discards anything.

| Choice | Before switching | After switching |
| --- | --- | --- |
| Smart switch | Stash only the listed changes | Try to restore contents and staging; keep the stash |
| Force switch | Confirm again and stash the listed changes, without running `git switch -f` | Keep the stash without applying it |

If a switch fails after stashing, GitDock attempts recovery when the original branch and file state allow it. An untracked file that collides with the destination can’t be restored automatically. Handle ignored, read-only, or inseparable changes manually. If recovery is incomplete, inspect the worktree and Stash before trying anything again.

### Branch context menu

Right-click a branch, click the trailing `›` in the picker, or press Right Arrow. Right-click also works in the History sidebar. Recent entries have the same actions as their local branches. Press Esc to dismiss or F2 to rename a focused local branch.

- **Start from the selected commit.** Create and switch to a new branch, or create a new branch and worktree in a new sibling directory. A new worktree neither switches the current one nor copies uncommitted edits.
- **Show Diff with Working Tree** compares the selected commit to files on disk and lists untracked files separately without switching or staging.
- **Update and Push** work on other local branches without switching. Updates require a remote upstream and cannot move branches in use by other worktrees. **Checkout and Update** checks for divergence before switching and fast-forwarding.
- **Rebase A onto B** rewrites local A. **Checkout and Rebase onto A** switches to the selected branch and replays its commits onto A. Checkout of a remote reuses a unique tracking branch or creates one. Rebase and Checkout and Update can stash tracked changes with confirmation and try to restore them afterwards, retaining the copy. Unrelated untracked files may stay in place. Review histories containing merges in a terminal. Avoid rewriting shared history.
- **Pull** fetches the selected branch before rebasing the current branch or merging into it. Direct rebase and merge actions use local refs without fetching or pushing.
- **Delete remote branch** affects all collaborators. Type the full name including the remote. The server tip must still match your selection. GitDock blocks deletion of the default branch, `main`, and `master`, and refuses deletion if it cannot verify the default or the fetch and push URLs differ.

### Compare, manage, and merge

- **Compare branches** shows commits unique to the right side and the diff between snapshots. Change or swap endpoints without switching branches.
- **Manage local branch** lets you rename a branch, change or remove its upstream, or delete it safely. Deletion is limited to another local branch merged into the current branch, unused by other worktrees, and accepted by `git branch -d`. This action only deletes the local branch.
- **Merge into current branch** uses a local or remote-tracking branch. Check the source, destination, and commit ID before confirming. It uses locally available commits without fetching, stashing, or pushing. Fast-forwards preserve unrelated edits. Diverged histories may require a merge commit, so commit or unstage existing staged changes first.

### Browse history

In **History**, select HEAD, all refs, a local or remote branch, or a tag to filter the graph without switching the worktree. Merge commits are compared to their first parent.

Select a commit to see its changed files on the right, with the commit message below. The tree groups files by module (using `pom.xml` in that revision) and folder, combining single-child folders into one path. Switch to **Folders** or **Flat**, or expand and collapse all folders. In narrow windows the tree appears below the commit list.

Click a file to preview its diff. Double-click or press **Enter** to maximize it and **Esc** to return. **Show diff** above the tree toggles the preview. File history selects the matching file automatically.

History loads in pages of 150. Search the full selected history by subject, body, author, hash, or ref and filter by date or author. Collapse the refs pane or drag the divider below the commit list to adjust the preview height.

**Cherry-pick onto the current branch**: Check out the destination branch with a clean worktree, then select the source branch in the History sidebar. Click a commit and use the cherry icon in the toolbar, or right-click and choose **Cherry-pick**. Review the destination branch, commit order, and files for each commit before confirming. Expand a file to see its diff.

- Click a row to select just that commit. Selected rows are highlighted. **⌘ / Ctrl**-click to add or remove individual commits; picks run in selection order. **Shift**-click selects a range in bottom-to-top order, usually oldest first. Select two commits to compare them in order.
- Right-click a selected row to act on the group or any other row to act on that commit alone. Filtering preserves the selection. Show hidden selections again or make a new selection before picking a batch.
- Pick up to 50 commits at a time. Errors or conflicts stop the batch without undoing completed picks. After resolving the current pick, select the remaining commits again.

Right-click a commit to **Revert**, create and switch to a branch from it, or create a local lightweight tag. Right-click a pair of selected commits to **Compare commits** in selection order. To undo several unpublished commits, right-click an ancestor and choose **Soft reset to this commit…**. Review the commits and files before confirming. This requires a clean worktree and index, leaves files on disk untouched, and keeps the changes staged. Fetch first to update remote-tracking refs.

Open **History actions** next to the commit ID. With a clean worktree, you can cherry-pick or revert a commit. For merges, the first parent is the mainline. **Restore selected file** writes the historical version to the worktree without staging it. If that commit deleted the file, GitDock restores the preceding version. Local edits or an untracked file at the same path block the restore.

## Remote sync

**Fetch** updates refs from all configured remotes without merging into the worktree. The ↑ / ↓ counts compare your branch with the last fetched upstream. A missing upstream or unknown count is labeled rather than shown as zero. Create a branch before syncing from a detached HEAD.

### Update the current branch

**Update** only fetches the remote associated with the current upstream. Fast-forward only is the default. Choose merge or rebase for divergence and optionally remember the method for this repository. Merge can create a commit; rebase rewrites local history. Review and confirm the tracked changes to stash. Handle partially staged files, staged deletions, and special files manually first.

If local edits might be overwritten, review the upstream commit and affected files. Canceling keeps only the fetch results. Confirming **Smart update** stashes just the listed changes, fast-forwards, and tries to restore their contents and staging. GitDock keeps the stash. Changes to the upstream commit or selected files require a new confirmation.

If the fast-forward fails, GitDock attempts recovery when the original branch and file state allow it. If the update succeeds but recovery is incomplete, check the worktree and Stash. Resolve conflicts rather than applying the stash again.

### Preview a push

1. Click **Push** in the top-right toolbar or a local branch’s menu. The remote is read-only and follows Git settings such as `branch.<name>.pushRemote`. GitDock checks the push URL and previews outgoing commits automatically. **Commit & Push** starts this check after the local commit.
2. Type part of a destination branch name to search branches already fetched from that remote. Click a match or use ↑/↓ and Enter. Esc dismisses suggestions. You can also type a new branch name. The preview refreshes when you select a branch or pause typing. If the check fails, click **Retry**.
3. Select the branch on the left for the combined changes, or a commit for just its changes. The file tree on the right supports folder, module, and flat views. Double-click a file or press Enter to see its diff. For the combined diff, **Raw patch** shows the full Git patch (32 MiB limit per command).
4. Verify the destination and confirm. Selecting a commit only changes the preview. GitDock pushes all outgoing commits on the branch, not uncommitted edits. Canceling keeps the local commit. A first push sets up tracking if there’s no upstream.

A new branch preview reads reachable history in pages of 100 commits. Existing branches must fast-forward. GitDock pushes to one remote branch at a time and doesn’t support mirror, batch, or force pushes.

## Resolve conflicts

GitDock leaves conflicts for you to resolve after a merge, rebase, single cherry-pick, or revert. During rebase, distinguish the new base plus replayed commits from the commit currently being replayed. Repeat these steps if continuing stops at another conflict.

1. Click **Resolve conflicts** at the top. Edit the merge result in the center, with your version on the left and the incoming version on the right. Expand **Common base** to see the original.
2. Navigate between conflict blocks and accept the left or right side, or edit the center pane to remove conflict markers. To use an entire version, select it under **Resolution**. Manual drafts survive switching files and reopening the dialog, not closing the panel or changes to the file version. Review, apply and stage. For binaries, choose a whole side.
3. After resolving every conflict, check the staged files and click **Continue operation**. Back up any resolutions you need before aborting, as aborting discards them.

You can resolve stash conflicts file by file without creating a commit. Use the terminal for files with more than 240,000 bytes on either side, special files, submodules, apply-backend rebases, or other multi-commit sequences. Refresh the panel afterward.

## Save and restore changes

The repository needs an initial commit. Select files in **Commit**, choose an action above the file tree, and verify the repository, branch, and all paths, excluding checked files hidden by the filter. Saving removes the selected changes from the worktree and index.

- **Shelve** saves a patch in the current worktree’s Git directory. It supports untracked files and binary patches up to 32 MiB per patch. Open **Shelf** to preview, restore as unstaged changes, or permanently delete a copy after confirmation.
- **Stash** uses native Git Stash, shared by linked worktrees. **Stash** can also preview and apply entries from other tools. GitDock runs `git stash apply --index` by object ID and keeps the entry. Use Shelf instead if you have unselected staged changes or selected staged deletions.
- **Roll back** creates and verifies a backup before restoring selected files to HEAD. It works on tracked files, including staged additions. It doesn’t delete untracked files or undo commits. Find the backup in **Shelf**.

Restoring keeps the saved copy by default. Resolve local changes at the destination first. Applying a stash also requires a clean index and an unchanged base for affected files. If an operation fails, check Git status and the saved copy before retrying.

Patches and stashes contain file contents. Keep secrets out of them. GitDock stops shelving, stashing, or rolling back if filters, `ident`, encoding, or line-ending settings (including `core.eol` with text attributes) could change the backup. Keep a separate copy of the original files in these cases.

## Safeguards

- **Commit scope.** For partially selected files GitDock rechecks the diff and builds the commit in a temporary index. For whole-file commits it handles new files with intent-to-add and `git commit --only`. After a normal hook rejection it cleans up new entries still marked intent-to-add. If a staged deletion has a new file at the same path (such as an untracked `.env`), or a file and directory trade places, GitDock blocks path-based writes. Inspect the index in the terminal.
- **Commit hooks.** Regular commits, staged commits, and amendments check contents, paths, and permissions. A temporary hook directory forwards the project’s hooks without changing repository settings. If a hook stages different content, the commit stops. Inspect any edits on disk and refresh. If a mismatch is detected only after the commit or verification fails, GitDock warns you and skips push confirmation without undoing the commit.
- **System files.** GitDock excludes exact filenames `.DS_Store`, `Thumbs.db`, and `desktop.ini` from staging and committing, case-insensitively in any directory. Untracked copies are hidden. Tracked or staged changes are read-only and skipped by group selection. GitDock doesn’t delete them, clear the index, or change ignore rules.
- **System files in history.** Unrelated untracked system files don’t block a switch, update, or merge. You can preview but not apply an external stash containing system files. A diverged merge stops if incoming changes affect system files. Fast-forwarding to existing commits is unaffected.
- **Concurrent work.** The panel refreshes when it regains focus or when you click Refresh. Check the branch, commits, push URL, and selected files before acting. Avoid editing the index or switching branches in other tools at the same time. GitDock doesn’t offer hard resets.

- **Background refresh.** While the panel is visible and idle, it checks the worktree and refs every five seconds and refreshes only on changes. Large file trees and histories render rows near the viewport.

## Troubleshooting

### GitDock is missing from the tab list

Check that your Codex desktop client supports MCP App tabs. In a local session, open the side panel and click **+**. If GitDock isn’t listed among the shortcuts, expand the full tools list.

Run `codex plugin list --marketplace git-dock` (use `git-dock-local` for ZIP installs) to check that the plugin is installed and enabled. Verify that the MCP server is connected and the desktop process can find Node.js and Git.

### The panel won’t load or the session is invalid

Reopen the GitDock tab in the target project’s local session. If the problem persists, save your work and restart the desktop app. Don’t repeatedly click Commit or Push.

To check the repository path and groups, run this from the GitDock project root:

```sh
npm start -- --check "/path/to/project"
```

### Another window is using the repository

Check for active Git operations. If the warning persists after a crash, inspect the process ID in the GitDock lock file shown in the warning and check the working tree and index. Remove this dedicated lock manually **only after confirming that the process and Git operations have ended**. Never delete Git’s own locks.

### Remote authentication fails

Configure a Git credential helper or SSH agent in the terminal. The panel doesn’t collect passwords or provide an interactive terminal. Run it on a local host with access to both the repository and the desktop app.

## Development

From the project root:

```sh
npm ci --ignore-scripts  # Development dependencies for tests and editor bundling
npm test                 # Temporary repos, local bare remotes, APIs, graph layout, MCP handshake
npm run test:upgrade     # Optional: test npx install, repeat updates, in-panel upgrade and MCP startup in isolation
npm run build:editor     # Regenerate the offline bundle and notices after editor dependency updates
npm run test:dom         # Codex panel flows with and without a project directory
npm run dist             # Build dist/GitDock-<version>.zip for all platforms, replacing only that version
```

DOM tests don’t replace visual checks in the desktop app.

The plugin lives in [plugins/git-dock](../plugins/git-dock/). `panel.mjs` bundles the UI into a self-contained MCP resource. `ui/bridge.mjs` communicates with the host via MCP Apps. `mcp.mjs` issues a random credential in the open tool’s result metadata. The app-only tool returns it as an argument, and the server checks the host thread ID as well. This doesn’t depend on forwarding custom request metadata. Credentials and repository contents stay out of chat text. Git uses local credentials, signing settings, and hooks.

`.mcp.json` uses a versioned local marketplace installation path and leaves `cwd` unset to avoid running a same-named script in the project. Use an absolute path for a custom `CODEX_HOME`. The manifest supplies the panel resource version and server version. The release script keeps the launch path in sync with the canonical version in `package.json`.

### Publishing to GitHub

Merging a PR into `main` publishes a patch by default. Before merging, use the `minor` or `major` PR label to change the bump, or `skip-release` to skip publishing. No manual version change or tag push is needed. See the [branch and release policy](../CONTRIBUTING.md) for setup, branch names and retries.

To verify a download, run `shasum -a 256 -c GitDock-0.0.2.zip.sha256` alongside the ZIP, substituting the downloaded version.
