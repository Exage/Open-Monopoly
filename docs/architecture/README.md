# Architecture

| Component  | Technology          |
| ---------- | ------------------- |
| Web client | Next.js             |
| Server     | Framework undecided |
| Database   | MongoDB             |

The web client lives in [apps/web](../../apps/web/) and the server in [apps/server](../../apps/server/). The [contracts](../../packages/contracts/) package defines shared types and message formats.

## Game packages

The two private TypeScript workspaces use ES modules.
The [game modes package](../../packages/game-modes/) depends on the [engine](../../packages/game-engine/).
The engine builds and runs its tests independently of the modes. Neither package depends on the apps
or the transport contracts.

Import these packages by name from other workspaces. Their only public entry points are
`@open-monopoly/game-engine` and `@open-monopoly/game-modes`.

### Creating a match

Import `createGame` and its domain types from `@open-monopoly/game-engine`.
`createGame(mode, setup, nowMs)` accepts a rules ID and version through `Mode`. The caller
supplies the match ID, ordered player IDs, seed and fixed preset through `Setup`. Pass the
current time in whole milliseconds. The opening decision has no deadline.

The engine validates the inputs and copies the board and starting cash into the match.
Changing the original preset or player list later leaves this match unchanged. Success
returns the initial state at revision zero and a single `turn-started` event. On failure,
the result contains only `ok: false` and a `RuleError`.

`GameState` is a read-only JSON snapshot. It records the mode ID and version, resolved config,
players, turn, pending decision and random generator state. `turn.ownerId` identifies the player
whose turn it is. `decision.actorId` identifies the player who can respond.

The [first-turn example](../../packages/game-engine/test/first-turn.ts) creates a match and
uses the returned decision ID and revision to prepare the first player's `roll` input.

### Deterministic rolls

Each match starts with an unsigned 32-bit seed (0 through 4,294,967,295). The engine keeps
the current counter in `GameState.randomState`. Each draw adds `0x9e3779b9` modulo 2³² and
mixes the counter with MurmurHash3's `fmix32`. Rejection sampling gives each die face the same
number of possible input values.

`rollDice` returns two six-sided dice and the next counter. Only an accepted transition should
save that counter. Restoring the saved counter reproduces the next roll without replaying the
match. The counter stays private to the engine.
