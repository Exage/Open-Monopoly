# Development

The root [package.json](../../package.json) defines npm workspaces for the apps in `apps/*` and shared packages in `packages/*`.

## Code checks

Run these commands from the repository root with Node.js 24 and npm.

```sh
npm ci
npm run lint
npm run format:check
```

ESLint checks JavaScript and TypeScript across the workspaces. Next.js Core Web Vitals and
React Hooks rules apply only to `apps/web`. See the [web conventions](../../apps/web/AGENTS.md)
for the route and screen layout.

Run `npm run format` to apply Prettier across the repository. VS Code uses the same settings on
save with the recommended Prettier extension. The ESLint extension shows diagnostics in the editor.

## Build and test the game packages

Build the engine first so the modes package can resolve its JavaScript and TypeScript declarations.

```sh
npm run build --workspace @open-monopoly/game-engine
npm run build --workspace @open-monopoly/game-modes
```

Each test script builds and type-checks its own package before running the Node.js test runner.
To build and test both packages in one pass, run these commands from the repository root.

```sh
npm test --workspace @open-monopoly/game-engine
npm test --workspace @open-monopoly/game-modes
```

## Verify the workspace structure

Run this command from the project root.

```sh
npm pkg get name --workspaces
```

You can run this check without installing dependencies. The output should list five workspaces.

- `@open-monopoly/web`
- `@open-monopoly/server`
- `@open-monopoly/contracts`
- `@open-monopoly/game-engine`
- `@open-monopoly/game-modes`
