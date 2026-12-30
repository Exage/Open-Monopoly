# Web client

Use the Next.js App Router. For version-specific behavior, consult the installed Next.js guides
in `next/dist/docs/` when available. When setting up TypeScript, enable strict mode and map
`@/*` to the root of `apps/web`.

## Routes and screens

Keep `app/layout.tsx` responsible for the document shell and global styles. Put browser routes
in `app/(web)/`. Each `page.tsx` renders its screen and passes any required route inputs.

For example, the `/lobby` route would use this structure.

```text
app/
  (web)/lobby/page.tsx
  screens/lobby/
    index.ts               # Re-export LobbyScreen
    lobby.component.tsx    # Named export and screen layout
    lobby.hook.ts          # Optional useLobbyScreenHook
```

- Start with `index.ts` and `<name>.component.tsx`. Use named exports ending in `Screen` for screens.
- Add `<name>.hook.ts` when state, effects, or callbacks warrant a hook. Use `use<Name>Hook`
  for components and `use<Name>ScreenHook` for screens.
- Keep screen-specific UI in `components/` and pure helpers in `lib/` within the screen folder.
  Keep small types and constants with their owner. Create optional files only when used.
- Keep component styles with the component. Reserve global styles for design tokens, resets,
  and document defaults.
- Move UI, hooks, and utilities used by multiple screens to `app/shared/components/`,
  `app/shared/hooks/`, and `app/shared/utils/` respectively.

## Client and server

- Default to Server Components. Place `'use client'` at the smallest interactive boundary that
  needs client hooks, event handlers, or browser APIs.
- Keep network calls out of JSX. Put shared HTTP request functions in `app/shared/api/requests/`
  as endpoints are added. Use `@open-monopoly/contracts` for shared message types.
- Keep `apps/server` imports out of the web app. Check re-exports for server-only dependencies
  before exposing them to a Client Component.
