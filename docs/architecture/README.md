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

The [classic mode example](../../packages/game-modes/test/classic.test.mjs) imports
`classicMode` and `classicPreset` from `@open-monopoly/game-modes`. It creates a match,
reads the active player's view and submits a roll using only the public engine API.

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

### Reading a player's view

Call `getPlayerView(mode, state, viewer)` with a player ID or `null` for a spectator.
The function returns a `PlayerView` with the match ID, revision, status, round, board,
players, turn owner, public decision and viewer's `legalActions`. A spectator or unknown
player ID receives the public information and an empty action list.

The engine copies public fields into the view. Reading the view leaves the snapshot and
dice sequence unchanged. Keep the full snapshot, including the random counter, on the server.
If the mode ID or rules version differs from the snapshot, `getPlayerView` throws
`Error('wrong-mode')` before returning any data.

### Executing a command

The [first-turn example](../../packages/game-engine/test/first-turn.ts) uses `createGame` and
`execute` from `@open-monopoly/game-engine`. Call `execute(mode, state, input, nowMs)` with
the current snapshot and the same mode ID and rules version. The player input carries the
actor ID, expected revision, decision ID and action. The engine rechecks roll eligibility
using the same rule as the view and supplies the dice.

On success, use the returned snapshot for the next command. A roll advances the revision
once and emits `dice-rolled`, `moved` and `turn-started` in order. The snapshot already
includes all three effects. A rejected command returns only an error and leaves the original
snapshot and dice sequence unchanged.

### Deterministic rolls

Each match starts with an unsigned 32-bit seed (0 through 4,294,967,295). The engine keeps
the current counter in `GameState.randomState`. Each draw adds `0x9e3779b9` modulo 2³² and
mixes the counter with MurmurHash3's `fmix32`. Rejection sampling gives each die face the same
number of possible input values.

The internal `rollDice` function returns two six-sided dice and the next counter. An accepted
roll saves that counter in the new snapshot. Restoring the saved counter reproduces the next
roll without replaying the match. The counter stays out of public events.
