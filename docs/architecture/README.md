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
supplies the match ID, ordered player IDs, seed, trusted preset and optional room settings
through `Setup`. Pass the current time in whole milliseconds. The opening decision uses the
resolved roll duration.

The engine resolves and copies the configuration before distributing any starting properties.
Later edits to the preset, overrides or player list leave this match unchanged. Success
returns the initial state at revision zero and a single `turn-started` event. On failure,
the result contains only `ok: false` and a `RuleError`.

`GameState` is a read-only JSON snapshot. It records the mode ID and version, resolved config,
players in seat order, round, turn, pending decision and random generator state. `turn.ownerId`
identifies the player whose turn it is. `turn.consecutiveDoubles` counts the doubles in the
current streak. `decision.actorId` identifies the player who can respond. The engine increments
the private `decisionSequence` each time it opens a decision, including for a bonus roll.
Clients must use the current decision ID from the view.

### Choosing a preset and room settings

The [classic presets](../../packages/game-modes/src/classic/preset.ts) use the same rules.
Pass `classicPreset` without overrides for a fixed game. With `configurableClassicPreset`,
the caller can supply a subset of the allowed settings.

```ts
import { createGame, type RoomSettings } from '@open-monopoly/game-engine'
import { classicMode, configurableClassicPreset } from '@open-monopoly/game-modes'

const overrides = {
  boardId: 'harbor',
  startingCash: 150,
  startingOwnership: { kind: 'random-per-player', count: 2 },
  auctionStep: 10,
  tradeLimit: 2,
  timers: { roll: 30_000, purchase: null, payment: 60_000, bid: 15_000, trade: 30_000 },
  propertyPrices: { park: 75 },
  propertyRents: { park: 20 },
} satisfies RoomSettings

const opened = createGame(
  classicMode,
  {
    matchId: 'harbor-1',
    playerIds: ['A', 'B', 'C'],
    seed: 42,
    preset: configurableClassicPreset,
    overrides,
  },
  1000
)
```

`Preset.config` supplies the defaults. Each entry in `Preset.editable` names one allowed key.
Numeric settings and per-property amounts have inclusive `min` and `max` bounds.
`startingOwnership` uses `maxPerPlayer` to cap the number of free properties per seat.
`boardId` selects a board and its groups from the preset's `options`. The room supplies only
the ID. Price and rent changes target properties by ID on the selected board. Remaining
properties keep their printed values. A numeric `propertyRents` override replaces a fixed,
count-based or dice-based tariff with a fixed amount. On a level tariff it sets the base and
full-set rent while preserving the higher levels. The saved config contains the resulting
cells and groups.

An empty `editable` list locks the entire preset. Unknown or locked settings return
`invalid-config` with field `overrides`. An invalid value identifies the failing field.
The engine also checks the player count against the resolved limits and verifies that the board
has enough properties for the requested deal. The [preset tests](../../packages/game-modes/test/presets.test.mjs)
exercise both presets through the public package exports.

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

The engine reads `lapIncome` from the resolved configuration. The [classic start rule](../../packages/game-modes/src/classic/mode.ts)
reads `landingReward` from the start cell's own `config`. Both values must be nonnegative
safe integers. Omitting either amount or setting it to zero disables that reward.

Classic rules version 2 moved the former top-level `startLandingBonus` into the start cell
as `config.landingReward`. Unsupported top-level settings cause `createGame` to return
`invalid-config` with field `preset`. Version 3 adds bonus rolls and saves turn skips,
the double streak and the decision counter. Version 4 adds property prices and rent, ownership,
pending purchases and bills, and surrender. Version 5 introduces timed decisions and the
classic timeout rules. Version 6 introduces rent schedules, improvements, mortgages and
liquidation. Version 7 adds bids, private offers and resuming interrupted decisions.
Version 8 adds configurable cells, bank bills, weighted draws and cell choices.
Earlier snapshots require the matching engine and rules version.

### Reading a player's view

Call `getPlayerView(mode, state, viewer)` with a player ID or `null` for a spectator.
The function returns a `PlayerView` with the match ID, revision, status, round, board,
players with their status and pending skips, property holdings, turn owner, double streak,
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
the same rules as the view. A property management action carries `type` and `propertyId`.
A trade proposal carries a recipient and two sides. A `choose` action carries an `optionId`.
Other actions carry only `type`.
The engine supplies the dice, purchase target, next bid and amounts due.

On success, use the returned snapshot for the next command. Each accepted command advances
the revision once. A roll emits `dice-rolled` followed by the effects of that roll. The last
event is `purchase-offered`, `bill-opened`, `cell-choice-opened`, `bonus-roll-granted`,
`turn-started` or `game-finished`. The snapshot already includes all effects. A rejected command returns
only an error and leaves the original snapshot and dice sequence unchanged.

### Decision deadlines and recovery

`GameConfig.timers` accepts `null` or a `DecisionTimers` object. Omit the setting or use
`null` to disable all deadlines. An object supplies `roll`, `purchase` and `payment` and
can include `bid`, `trade` and `cell-choice`. Each duration is a positive whole number of milliseconds
or `null`. An omitted optional duration leaves that decision untimed. If a preset
allows timer changes, a room can replace the whole object or disable all timers.
Its `min` and `max` apply to each enabled duration.

The host supplies `nowMs` to every transition. Opening a timed decision sets its
`deadlineMs` to `nowMs + durationMs` once. The engine rejects unsafe integer sums.
The host sends the current server time alongside the viewer's `PlayerView`, which
includes the saved deadline. Reading the view never advances the game.

After restoring a snapshot with the matching mode and version, use the saved decision.
Skip scheduling when the decision or deadline is null. Otherwise schedule the remaining
time or process an overdue decision immediately. For example, this call processes a
timeout after a restart.

```ts
import { execute, type GameState } from '@open-monopoly/game-engine'
import { classicMode } from '@open-monopoly/game-modes'

function expireIfDue(state: GameState, nowMs: number) {
  const decision = state.decision
  if (!decision || decision.deadlineMs === null || nowMs < decision.deadlineMs) {
    return
  }
  const input = {
    kind: 'expire',
    decisionId: decision.id,
    deadlineMs: decision.deadlineMs,
  } as const
  return execute(classicMode, state, input, nowMs)
}
```

Only the host can submit `expire`. A scheduled callback must keep the original ID and
deadline and submit them against the latest committed state. A revision change alone
does not invalidate a timeout. The engine returns `not-due` for an early signal and
`stale-decision` for a disabled, superseded or completed decision. At or after the
deadline a player command returns `expired`. Process the timeout before admitting more
commands. Rejected inputs leave the snapshot unchanged and produce no events.

A mode with any active timer must implement `onTimeout(decisionType)`. The engine checks
the returned outcome and uses the same operations as for player actions. A bid timeout
must return `withdraw`, a trade timeout must return `reject` and a cell choice timeout
must return `choose-default`. The
[classic timeout tests](../../packages/game-modes/test/timeouts.test.mjs) cover the event
order, settlement and the next decision after a restart.

### Resolving property landings

Each property cell defines a nonnegative safe integer `price` and a `rent` value. The engine
stores ownership once in `properties[cellId].ownerId`. Unassigned properties have owner `null`.
Starting grants and purchases share the same ownership check. On a resolved property
landing, `mode.onProperty` receives the actor, owner and property IDs, price and calculated rent.
Omitting the callback leaves property landings without an effect.

| Outcome    | Decision and continuation                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `finish`   | Complete the move immediately.                                                                                            |
| `purchase` | Offer an unowned property at its printed price. `buy` debits and assigns together. `decline` starts bidding when enabled. |
| `rent`     | Open a bill for positive rent owed to another active player. `pay` transfers the stored amount and closes the bill.       |

During either decision, `move` retains the dice, direction and eligibility for a bonus roll.
The purchase decision stores `propertyId` and `price`. A payment decision references the saved
`bill` by `billId`. A rent bill fixes the debtor, creditor, property and assessed amount.
A cell bill records `reason: 'cell'`, the originating `cellId` and `creditorId: null`.
The bank collects the payment and the event reports zero credited to other players.
An unaffordable `buy` or `pay` returns `insufficient-funds` and leaves the decision open.

The mode can enable `surrender` for each decision through `canSurrender`. All exits use
the same liquidation path. The engine credits improvement refunds and advances on
unpledged titles, emitting `assets-liquidated` for positive proceeds. It then settles
any open bill up to the resulting cash balance, releases every title and eliminates
the player. Both full payment and surrender use the same transfer. The `bill-paid`
event records `assessedAmount`, `paidAmount` and `creditedAmount` separately.

### Property tariffs and actions

The `Rent` type accepts a fixed nonnegative integer or one of three schedules.

| Schedule                                             | Calculation                                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `{ kind: 'level', amounts, fullSetRent, buildCost }` | Index `amounts` by level, starting at zero. Use `fullSetRent` at level zero when the owner holds the group. The last index sets the cap. |
| `{ kind: 'ownership-count', amounts }`               | One entry per group member. The first entry applies to one owned property.                                                               |
| `{ kind: 'roll', multiplier }`                       | Multiply the sum of the current pair of dice by `multiplier`, including on a transfer.                                                   |

Set `config.saleRefundPercent` for level schedules. Set `config.mortgage` with
`advancePercent`, `redemptionPercent` and `durationRounds` to enable mortgages. Both
percentages use the configured price even for a free starting title. Advances and
per-level refunds round down. Redemption rounds up. The engine computes the intermediate
products with integer arithmetic and stores only safe integer amounts.

The mode chooses permissions through `canManageProperty(action, decision)`. With no
callback, property management is disabled. A mode can set `countMortgagedForRent` to
include pledged properties in set bonuses and ownership counts. A pledged destination
always yields zero. See the [game guide](../game/) for the classic policy.

Each property management entry in `legalActions` specifies a concrete target, for example
`{ type: 'sell-level', propertyId: 'garden' }`. The engine checks the target, ownership,
group, limits and balance for both the view and the command. An accepted `build`,
`sell-level`, `mortgage` or `redeem` updates the revision while retaining the decision ID,
deadline, dice and any saved bill. The [classic property tests](../../packages/game-modes/test/properties.test.mjs)
demonstrate funding a purchase and paying a timed bill after a JSON restore.

The snapshot records a positive `level` or an outstanding `mortgageExpiryRound` on
each affected title. The engine releases due mortgages on each round boundary, before
processing seat skips. `turn.builtGroupIds` records groups already improved during this
move and resets when a regular or bonus roll opens. The public view derives refund and
mortgage amounts and a rent preview for variable or mortgage-enabled properties.
Dice-based previews are `null` until a roll is available.

### Interrupting a move

The host always routes replies to `decision.actorId`. During a bid or trade this seat
differs from `turn.ownerId`. While the engine waits, it keeps the original owner's
position, `move`, open `bill` and per-move limits. Bidding around the table never
advances the round.

Set `auctionStep` to a positive integer to enable auctions. Omitting it or choosing
`null` disables them. The `bid` decision stores the property ID, next price, current
`highBidderId` and `withdrawnIds`. Callers submit `raise` or `withdraw` without a price.
The first commitment is at the printed price. Each later one adds the increment.
Only settlement debits the winner and assigns the property through the purchase path.
The [auction tests](../../packages/game-engine/test/auction.test.mjs) cover bidding,
withdrawals, restored timers and a return to the original owner's bonus roll.

Set `tradeLimit` to the number of offers allowed per move. Omitting it or choosing
zero disables trades. Each available `offer-trade` entry in `PlayerView.legalActions`
is a `TradeOption` with a recipient, eligible property IDs and the two cash limits.
Select terms within those limits to construct a `TradeOffer`.

```ts
import type { TradeOffer } from '@open-monopoly/game-engine'

const offer = {
  type: 'offer-trade',
  recipientId: 'C',
  give: { cash: 100, propertyIds: [] },
  receive: { cash: 0, propertyIds: ['market'] },
} satisfies TradeOffer
```

The engine checks the entire exchange at proposal and acceptance. A valid proposal
increments `turn.offersMade` and opens one `trade` decision. The private snapshot's
`trade.resume` stores the suspended roll, quoted purchase or payment reference.
Only the parties receive `view.trade`, which contains `give` and `receive`. The public
events `trade-offered`, `trade-accepted` and `trade-rejected` identify the two players.

The recipient submits `accept` or `reject`. Either reply removes the offer and reopens
the suspended decision with a new ID and a fresh deadline. The bill ID and amount stay
fixed. Earlier timers become stale. The [interruption tests](../../packages/game-modes/test/interruptions.test.mjs)
follow a saved trade through rejection, sale of an improvement, payment and a bonus roll.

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

### Defining a cell rule

A mode registers trusted `CellRule` objects by type in `mode.cells`. Each instance on the
board has a unique `id`, a `type` and optional public JSON `config`. Only `start` has a
built-in role and accepts a rule. The engine reserves `empty`, `transfer` and `property`
and handles purchases and rent through `onProperty`. Unknown types fail board validation.

At setup the engine calls `validate` with a copy of the config, defaulting to `{}` when
omitted. A rule for weighted outcomes can also use the second argument's `isValidDraw`
check to validate the weights, effects and destinations against the selected board.
The [classic rules](../../packages/game-modes/src/classic/mode.ts) and
[festival board](../../packages/game-modes/src/classic/preset.ts) show how to configure
a fixed penalty and a raffle. Select that board with `overrides: { boardId: 'festival' }`.

During play the engine supplies a read-only `CellContext` with `actorId`, `cellId`, `round`,
`config` and that instance's private `data`, initially `null`. It copies the config and
data before each call. The private snapshot stores `cellStates` by ID only after a rule
returns `nextData`. Omitting `nextData` preserves the old value. The engine checks for
finite JSON values, cycles and excessive nesting before copying data into the snapshot.
The nesting limit is 256 containers including the enclosing outcome or state map.

For each intermediate cell with an `onPass` handler the engine emits `cell-passed` and
applies its immediate credit, if any. An exact stop on start runs this crossing before
`onLand`. Direct movement skips crossings. A landing or choice handler returns a
`CellOutcome` with one effect.

| Effect           | Resolution                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `finish`         | Finish the move, including any pending bonus roll.                                                        |
| `credit`         | Add a nonnegative amount and emit `cash-credited` for a positive amount.                                  |
| `bill`           | Open a payment decision for a positive amount owed to the bank.                                           |
| `move`           | Move directly to a different cell by ID. Continue at the target only when `resolveLanding` is true.       |
| `draw`           | Select a weighted `finish`, `credit`, `bill` or `move` and emit `chance-drawn` with the zero-based index. |
| `choice`         | Save an option list, a default and the originating cell, then wait for a reply.                           |
| `skip-next-turn` | Schedule a skip of the player's next regular turn if none is pending.                                     |

Transfers and rule-driven moves share a limit of 64 resolved arrivals per input.
A repeated arrival, exhausted limit, invalid effect or balance overflow rejects the
input with `invalid-state`. No events, cell data, random draws or movement are committed.

### Resuming a cell choice

A rule returning `choice` must define `onChoice`, supply distinct nonblank option IDs and
include its `defaultId` in the list. The public decision names the cell. Only the actor
receives the available `{ type: 'choose', optionId }` actions. The engine checks the saved
cell against the token's position and invokes `onChoice(ctx, optionId)` for a valid reply
or the saved default on timeout. A reply can open another decision on the same move.

The [savings example](../../packages/game-modes/test/cells.test.mjs) extends
`classicMode.cells` under a separate mode ID and version. Two instances keep independent
balances across a JSON restart. The handlers live in the mode, outside the snapshot.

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

### Deterministic deals, rolls and draws

Each match starts with an unsigned 32-bit seed (0 through 4,294,967,295). The engine keeps
the current counter in `GameState.randomState`. Each draw adds `0x9e3779b9` modulo 2³² and
mixes the counter with MurmurHash3's `fmix32`. Rejection sampling gives each die face the same
number of possible input values.

With `startingOwnership.kind` set to `random-per-player`, the engine shuffles the property IDs
in board order once using Fisher–Yates. It deals from the front, one property per seat per
pass, until each seat has `count` properties. The first dice roll uses the counter saved after
the shuffle. Omitting `startingOwnership` or choosing `none` leaves the initial counter unchanged.

The internal `rollDice` function returns two six-sided dice and the next counter. Each
weighted draw uses the same counter and rejection sampling. Positive integer weights
must total at most 2³². The engine draws a number from zero up to the total, exclusive,
and selects the first cumulative weight greater than that number. The snapshot saves the
counter after all draws. Restoring it reproduces the next draw without replaying the match.
The counter stays out of public events.
