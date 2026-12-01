# Editor and source control

## Editing files

Files open in a Monaco editor (the editor of VS Code) with syntax colours, find and replace,
folding and the lines changed since the last commit marked in the gutter.

- Edits stay in memory until you save: **Mod+S**, the **Save** button, or **Save All**
  (Mod+Alt+S). Unsaved files have a ● on their name, the Editor tab and the explorer row.
- **Files** is the first view of the activity bar (Ctrl/Cmd+Shift+E): the repository's files; click one to open it in the **Editor** panel (bottom, right or center — move it like any panel).
- **The project** is the button at the top left, like an editor's title: it shows the repository and branch; click it for its path, file and symbol counts, the indexed commit and languages, Open repository, Re-index, Load index and recent repositories.
- Before writing, Code Atlas checks that the file on disk is still the one you opened. If
  something else changed it (a formatter, the AI, git), you choose **Compare**, **Reload from
  disk** or **Overwrite**.
- Saving re-indexes, so the graph, findings and docs follow your edit.
- Closing the window with unsaved files asks before discarding them.

## Source control

The **Source control** view (Mod+Alt+6) works like VS Code's, using the git on your computer
and its credentials:

- the branch with ↑ahead ↓behind, **Fetch**, **Pull** (fast-forward only) and **Push**
  (sets the upstream on the first push);
- **Merge conflicts**, **Staged changes** and **Changes** with status letters; stage (+),
  unstage (−), discard (↶, after confirmation), or all at once;
- click a change for a side-by-side diff with the last commit;
- a commit box (Mod+Enter); with nothing staged it offers to commit everything;
- the branch picker switches or creates branches;
- **File history** lists the commits of a file and shows what each changed.

Every git command is also in the palette (**Git: Commit**, **Git: Switch Branch…**, …).
