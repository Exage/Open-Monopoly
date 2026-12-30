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

## Verify the workspace structure

Run this command from the project root.

```sh
npm pkg get name --workspaces
```

The output should include `@open-monopoly/web`, `@open-monopoly/server`, and `@open-monopoly/contracts`. You can run this check without installing dependencies.
