# Development

The root [package.json](../../package.json) defines npm workspaces for the apps in `apps/*` and shared packages in `packages/*`.

## Verify the workspace structure

Run this command from the project root.

```sh
npm pkg get name --workspaces
```

The output should include `@open-monopoly/web`, `@open-monopoly/server`, and `@open-monopoly/contracts`. You can run this check without installing dependencies.
