# Source Control — requirements (EARS)

| ID | Type | Requirement | Verified by |
| --- | --- | --- | --- |
| SCM-001 | Ubiquitous | The Source Control view shall show the branch with ahead / behind counts, merge conflicts, staged changes and unstaged changes (untracked included) of the opened folder, with paths relative to it. | git.test; e2e: Editor |
| SCM-002 | Event-driven | When the user stages, unstages or stages / unstages all, the system shall update the git index and the lists. | git.test; e2e: Editor |
| SCM-003 | Event-driven | When the user discards changes, the system shall ask first, then restore tracked files from HEAD and delete new files. | git.test; e2e: Editor |
| SCM-004 | Event-driven | When the user commits with a message, the system shall commit the staged changes; with nothing staged it shall ask, then stage everything and commit. | git.test; e2e: Editor |
| SCM-005 | Event-driven | When the user clicks a change, the system shall show a side-by-side diff (HEAD ↔ working tree, or HEAD ↔ staged). | e2e: Editor |
| SCM-006 | Event-driven | When the user creates or switches a branch, the system shall validate the name with git, switch (refused by git when local changes would be lost) and re-index. | git.test; e2e: Editor |
| SCM-007 | Event-driven | When the user fetches, pulls (fast-forward only) or pushes (setting the upstream on the first push), the system shall run git with prompts disabled and show git's message on failure, with a hint about credentials. | git.test |
| SCM-008 | Event-driven | When the user asks for a file's history, the system shall list its commits (following renames) and show what a commit changed. | git.test; e2e: Editor |
| SCM-009 | Ubiquitous | The explorer shall show status letters on changed files and highlight folders that contain changes; the editor shall mark lines added, modified and deleted against HEAD. | manual |
| SCM-010 | Unwanted | If a path is absolute, contains `..` or `.git`, or a revision is not a plain revision, the system shall refuse the operation; git runs without a shell. | git.test |

Back to [terms](../terms.md) · flow: [app-flows/source-control.md](../app-flows/source-control.md)
