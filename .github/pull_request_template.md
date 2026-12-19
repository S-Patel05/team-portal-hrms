## What and why

<!-- What does this change, and what problem does it solve? Link the issue: "Closes #123". -->

## How it was tested

<!-- Commands run, tests added, screens checked (with the demo seed). -->

## Checklist

- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm test` pass
- [ ] Tests added or updated for the change
- [ ] Authorisation is checked in the service layer (not only hidden in the UI)
- [ ] Schema changes come with a new migration from `pnpm db:generate` (no edits to released migrations)
- [ ] No real names, emails, salaries, hostnames, keys or env files in code, fixtures or screenshots
- [ ] Docs updated (README, `docs/`, `.env.example`) if behaviour or configuration changed
- [ ] Screenshots attached for UI changes
