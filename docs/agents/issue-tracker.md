# GitHub issue tracker

Use GitHub Issues on the `origin` remote for specs, implementation tickets, and decisions. Run `gh` from the repository checkout.

- List open work with `gh issue list`. Add `--state all` to include closed issues.
- Read the issue and discussion with `gh issue view <number> --comments`.
- Create a ticket with `gh issue create --title "Title" --body-file <file>`. Link any parent spec and relevant dependencies.
- Record decisions and verification in the issue or its comments. Use the [triage labels](triage-labels.md) to indicate the next action.
- Close the issue with `gh issue close <number>` after verifying its requirements. Remove any labels that refer to outstanding work.

Assign an unblocked issue when claimed. Record a decision in its own issue and link it from the parent.
