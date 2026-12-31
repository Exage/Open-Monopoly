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
`classicMode` and `classicPreset` from `@open-monopoly/game-modes`. It plays a match through
the public engine API, including a JSON save and restore while rent is due.

### Creating a match

Import `createGame` and its domain types from `@open-monopoly/game-engine`.
`createGame(mode, setup, nowMs)` accepts a rules ID and version through `Mode`. The caller
supplies the match ID, ordered player IDs, seed and fixed preset through `Setup`. Pass the
current time in whole milliseconds. The opening decision has no deadline.

The engine validates the inputs and copies the board, starting cash and rewards into the match.
Changing the original preset or player list later leaves this match unchanged. Success
returns the initial state at revision zero and a single `turn-started` event. On failure,
the result contains only `ok: false` and a `RuleError`.

`GameState` is a read-only JSON snapshot. It records the mode ID and version, resolved config,
players in seat order, round, turn, pending decision and random generator state. `turn.ownerId`
identifies the player whose turn it is. `turn.consecutiveDoubles` counts the doubles in the
current streak. `decision.actorId` identifies the player who can respond. The engine increments
the private `decisionSequence` each time it opens a decision, including for a bonus roll.
Clients must use the current decision ID from the view.

### Configuring a board

`GameConfig.board` is an ordered array of cells. Its length determines where movement wraps.
Positions and transfer targets use cell IDs, so changing the order keeps references intact.

```ts
import type { GameConfig } from '@open-monopoly/game-engine'

const config = {
  startingCash: 100,
  lapIncome: 10,
  groups: ['harbor'],
  board: [
    { id: 'home', type: 'start', config: { landingReward: 5 } },
    { id: 'ferry', type: 'transfer', targetId: 'port', resolveLanding: true },
    { id: 'park', type: 'empty' },
    { id: 'port', type: 'property', groupId: 'harbor', price: 60, rent: 15 },
  ],
} satisfies GameConfig
```

Omit `groups` for boards without properties. Group IDs must be unique, nonblank and used by
at least one property. Each transfer must specify a boolean `resolveLanding` and reference
another cell. `createGame` returns `invalid-config` with field `groups` for invalid group
declarations or `board` for invalid cells and references.

The engine reads `lapIncome` from the preset. The [classic start rule](../../packages/game-modes/src/classic/mode.ts)
reads `landingReward` from the start cell's own `config`. Both values must be nonnegative
safe integers. Omitting either amount or setting it to zero disables that reward.

Classic rules version 2 moved the former top-level `startLandingBonus` into the start cell
as `config.landingReward`. Unsupported top-level settings cause `createGame` to return
`invalid-config` with field `preset`. Version 3 adds bonus rolls and saves turn skips,
the double streak and the decision counter. Version 4 adds property prices and rent, ownership,
pending purchases and bills, and surrender. Earlier snapshots require the matching engine and
rules version.

### Reading a player's view

Call `getPlayerView(mode, state, viewer)` with a player ID or `null` for a spectator.
The function returns a `PlayerView` with the match ID, revision, status, round, board,
players with their status and pending skips, property owners, turn owner, double streak,
pending move, bill, public decision and viewer's `legalActions`. A spectator or unknown player
ID receives the public information and an empty action list.

The engine copies public fields into the view. Reading the view leaves the snapshot and
dice sequence unchanged. Keep the full snapshot, including the random counter, on the server.
If the mode ID or rules version differs from the snapshot, `getPlayerView` throws
`Error('wrong-mode')` before returning any data.

### Executing a command

The [first-turn example](../../packages/game-engine/test/first-turn.ts) uses `createGame` and
`execute` from `@open-monopoly/game-engine`. Call `execute(mode, state, input, nowMs)` with
the current snapshot and the same mode ID and rules version. The player input carries the
actor ID, expected revision, decision ID and action. The engine checks the action using
the same rules as the view. Each action carries just its `type`. The engine supplies the
dice, property ID, price and payment amount.

On success, use the returned snapshot for the next command. Each accepted command advances
the revision once. A roll emits `dice-rolled` followed by the effects of that roll. The last
event is `purchase-offered`, `bill-opened`, `bonus-roll-granted`, `turn-started` or
`game-finished`. The snapshot already includes all effects. A rejected command returns
only an error and leaves the original snapshot and dice sequence unchanged.

### Resolving property landings

Each property cell defines a nonnegative safe integer `price` and `rent`. The engine stores
ownership once in `properties[cellId].ownerId`, initially `null`. On a resolved property
landing, `mode.onProperty` receives the actor, owner and property IDs, price and rent.
Omitting the callback leaves property landings without an effect.

| Outcome    | Decision and continuation                                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `finish`   | Complete the move immediately.                                                                                                    |
| `purchase` | Offer an unowned property at its printed price. `buy` debits the player and assigns the title together. `decline` leaves it free. |
| `rent`     | Open a bill for positive rent owed to another active player. `pay` transfers the stored amount and closes the bill.               |

During either decision, `move` retains the dice, direction and eligibility for a bonus roll.
The purchase decision stores `propertyId` and `price`. A payment decision references the saved
`bill` by `billId`. The bill fixes the debtor, creditor, reason, property and assessed amount.
An unaffordable `buy` or `pay` returns `insufficient-funds` and leaves the decision open.

The mode can enable `surrender` for each decision through `canSurrender`. Surrender settles
any open bill up to the player's cash balance, releases every title and eliminates the player.
Both full payment and surrender use the same transfer. The `bill-paid` event records
`assessedAmount`, `paidAmount` and `creditedAmount` separately. The [game guide](../game/)
describes the classic rules.

### Movement events

The mode sets `rollDirection` to `forward` (the default) or `backward`. Players submit
only `{ type: 'roll' }`. Use a distinct mode ID or rules version when changing direction.

Each `moved` event records the starting cell in `from`, the ordered intermediate cell IDs
in `passed` and the destination in `to`. Repeated visits stay in the list. For example,
a five-step backward roll from index 2 on a 40-cell board passes indices 1, 0, 39 and 38
before landing at 37.

Each transfer produces a separate `moved` event with `direction: 'direct'` and `passed: []`.
Only the final position persists in the player snapshot. If a restored board leads to a
missing target or an automatic cycle, the entire roll fails with `invalid-state`.

For a forward roll the engine checks the start cell ID in `passed` and `to`. Each paid
crossing produces a `cash-credited` event with reason `lap-income` after the roll's `moved`
event and before any direct moves.

### Landing on start

A mode can supply a `CellRule` at `mode.cells.start`. The engine calls its `validate`
function at setup. A cell's public `config` contains numeric settings. Only the settings
are saved with the board. The mode supplies the functions on each call.

After all moves and lap payments, the engine calls `onLand` once if the token lands on
start and the final transfer allows landing effects. The rule receives the actor ID,
cell ID, round and a copy of the cell settings. Initial placement and intermediate
visits never trigger this callback.

The rule returns a `CellOutcome`. A `finish` effect ends landing resolution. For a `credit`
effect the engine validates the amount and emits `cash-credited` with reason
`start-landing-bonus` for a positive amount. A `skip-next-turn` effect sets the player's
`skipNextTurn` flag and emits `turn-skip-scheduled` only if no skip was pending.
An invalid effect or balance overflow rejects the entire roll with `invalid-state` and
publishes no events.

### Choosing what doubles do

By default, doubles grant a bonus roll. Classic mode uses this default. To change it,
define `onDouble` under a distinct mode ID or rules version. The engine calls the rule
once for matching dice, before movement. The read-only `DoubleContext` contains `ownerId`,
`position`, `round`, `dice` and `consecutiveDoubles`, including the current pair.

```ts
import type { Mode } from '@open-monopoly/game-engine'

const ordinaryDoubles = {
  id: 'ordinary-doubles',
  version: 1,
  onDouble: () => ({ kind: 'end-turn' }),
} satisfies Mode

const thirdDoubleEliminates = {
  id: 'third-double-eliminates',
  version: 1,
  onDouble({ consecutiveDoubles }) {
    return consecutiveDoubles === 3 ? { kind: 'eliminate' } : { kind: 'bonus-roll' }
  },
} satisfies Mode
```

The [turn rules](../../packages/game-engine/src/turns.ts) accept a `DoubleOutcome` from the mode.

| Outcome      | Effect                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `bonus-roll` | Move by the dice sum and resolve landing effects. An active owner gets another roll in the same round. |
| `end-turn`   | Move by the dice sum, resolve landing effects and hand off as on an ordinary roll.                     |
| `eliminate`  | Eliminate the owner immediately, before movement or rewards.                                           |
| `move`       | Move directly to `targetId`, follow the required boolean `resolveLanding` and hand off.                |
| `go-to-jail` | Move directly to `targetId`, suppress landing effects, emit `sent-to-jail` and hand off.               |

Both direct moves require a cell ID on the board and grant no lap income. The mode chooses
the jail destination. Going to jail adds no detention period. An unknown outcome, invalid
destination or missing landing flag for `move` rejects the roll with `wrong-mode`.

### Resolving the turn

A regular handoff resets the streak, even if the same player gets the next turn. Each
wrap past seat zero advances the round. Eliminated players keep their seats and are
passed over. An active player with `skipNextTurn` loses that regular turn and the engine
clears the flag and emits `turn-skipped`. Skipping a seat consumes no dice and opens no decision.

After `player-eliminated`, the engine checks the remaining active seats before handing off.
The optional `getWinner` rule receives their IDs in seating order and returns an active ID
or `null` to continue. Classic mode and the engine default award victory to the last active
player. The `game-finished` event identifies the winner. The snapshot and public view
have `status: 'finished'`, `result.winnerId` and null values for `turn` and `decision`.
All viewers have an empty action list and further commands return `finished`.

### Deterministic rolls

Each match starts with an unsigned 32-bit seed (0 through 4,294,967,295). The engine keeps
the current counter in `GameState.randomState`. Each draw adds `0x9e3779b9` modulo 2³² and
mixes the counter with MurmurHash3's `fmix32`. Rejection sampling gives each die face the same
number of possible input values.

The internal `rollDice` function returns two six-sided dice and the next counter. An accepted
roll saves that counter in the new snapshot. Restoring the saved counter reproduces the next
roll without replaying the match. The counter stays out of public events.
