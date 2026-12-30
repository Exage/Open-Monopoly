# Open Monopoly

Use npm workspaces from the repository root. Write code, comments, and documentation in English.

## Where to work

- `apps/web` contains the Next.js client. Read [the web conventions](apps/web/AGENTS.md) before
  changing the frontend.
- `apps/server` owns game logic and MongoDB access. Keep database models and secrets here.
- `packages/contracts` defines the types and messages exchanged by both apps. Keep it independent
  of app internals. When a message changes, check both the sender and the receiver.

## Making changes

- Use descriptive kebab-case names for application files and folders. Keep framework filenames intact.
- Keep code near its first use. Extract shared code when another consumer needs it or when doing so
  separates a clear responsibility.
- Preserve behavior and public contracts during refactors. Explain unusual constraints in comments.
- Update the relevant guide under `docs/` when game rules, architecture, design, or setup change.
- Run `npm run lint` and `npm run format:check`. Check the affected workspace's `package.json` for
  additional tests, type checks, or builds.
- Commit and push only when explicitly requested. A commit request does not authorize a push.
