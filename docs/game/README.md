# Game rules

## Classic mode

The current `classicMode` uses rules version 5. Its fixed `classicPreset` gives each player
100 units of cash. The four cells in order are `start`, `square`, `park` and `bridge`.
The park is the only property in the green group. It costs 60 units and charges 15 units
in rent. The square and bridge are empty.

Players and spectators can see the board, ownership, balances, positions, turn owner and
any pending purchase or rent bill. Only the player whose turn it is can act.

## Starting a match

A match needs at least two players with distinct IDs. Their order in the player list determines
the seating order. Every player starts active on the same start cell with the starting cash
specified for the match. All money amounts must be nonnegative safe integers.

Round one begins with the first player in the list. That player receives the first opportunity
to roll the dice. Opening the match consumes no rolls.

### Configurable classic games

The `configurableClassicPreset` starts with 200 units per player on the harbor board.
This board has a start cell and seven properties in three groups. The room may instead
select the four-cell classic board. Both boards pay 5 extra units for landing on start.

| Room setting                | Default        | Allowed values                                         |
| --------------------------- | -------------- | ------------------------------------------------------ |
| Minimum and maximum players | 2 and 6        | 2–6 each, with the minimum at or below the maximum     |
| Starting cash per player    | 200            | 0–1,000                                                |
| Board                       | `harbor`       | `harbor` or `classic`                                  |
| Income per forward lap      | 10             | 0–100                                                  |
| Purchase price and rent     | Printed values | 0–500 each per property                                |
| Starting ownership          | `none`         | `none` or `random-per-player` with 1–3 properties each |

With a random deal, each player gets one free property in seating order until everyone
has the requested number. The deal leaves players on start with their full cash balance.
No purchase or rent is due during setup. Normal rent rules apply from the first roll.
Three players can receive two properties each on the harbor board, leaving one available
to buy. A request for more properties than the board holds prevents the match from starting.

## Time limits

The fixed classic preset has no time limits. The configurable preset uses the following
defaults. A room can disable all timers, disable individual timers or set each duration
from 1 to 300,000 milliseconds.

| Decision |    Default | When time runs out                                                   |
| -------- | ---------: | -------------------------------------------------------------------- |
| Roll     | 30 seconds | The player leaves the game without rolling.                          |
| Purchase | 15 seconds | The player declines the purchase and keeps any bonus roll.           |
| Payment  | 60 seconds | The player pays as much of the bill as possible and leaves the game. |

Leaving the game releases the player's properties and cancels any bonus roll. The last
active player wins. Otherwise the next eligible player takes the turn.

An action must reach the engine before the deadline. Saving and restoring a match leaves
the deadline unchanged. Each new decision gets its own full duration, including a bonus roll.

## Board

The board is a ring of one or more cells in the order given by the preset. Each cell has a
unique, nonblank ID. Exactly one cell must have type `start`. It can appear anywhere in the ring.

Each property belongs to one declared group. Each group must contain at least one property.
A transfer points to a different cell by ID, anywhere on the same board. Players and spectators
can see these links.

## Rolling the dice

Only the player whose turn it is can roll. The engine rolls two six-sided dice and moves
that player's token by their sum. Classic mode moves forward, wrapping from the last cell
to the first. A mode with backward movement wraps from the first cell to the last.

## Start rewards

The classic preset pays 10 units each time a forward roll reaches start, including the
last step. The start cell pays another 5 units when the token lands there. On the four-cell
board, rolling 8 from start earns 25 units for two laps and one landing.

| How the token reaches start           | Lap income | Landing reward |
| ------------------------------------- | ---------: | -------------: |
| Initial placement                     |          0 |              0 |
| Passing start on a forward roll       |         10 |              0 |
| Last step of a forward roll           |         10 |              5 |
| Last step of a backward roll          |          0 |              5 |
| Transfer with `resolveLanding: true`  |          0 |              5 |
| Transfer with `resolveLanding: false` |          0 |              0 |

Passing start while moving backward earns nothing. A player keeps any lap income earned
before a transfer.

## Transfers

Landing on a transfer moves the token directly to its target. Passing a transfer during
a roll has no effect. A direct move crosses no intermediate cells.

With `resolveLanding: true`, the target takes effect, so another transfer can follow.
With `resolveLanding: false`, the token stops at the target, even on another transfer.
The engine rejects boards with endless chains of automatic transfers.

## Buying property and paying rent

Landing on an unowned property opens a purchase decision, even when the player cannot
afford it. With enough cash, the player can use `buy` to pay the quoted price to the bank
and take ownership. Choosing `decline` leaves the property unowned.

Players owe nothing on their own properties or on properties with zero rent. Otherwise,
visiting another player's property opens a bill for the rent assessed at that moment.
Opening the bill leaves both balances unchanged. The `pay` action transfers the full
amount to the owner once. If the visitor lacks the cash, the bill stays open.

While a purchase or payment is pending, the turn stays with the player who landed.
After buying, declining or paying, the player takes any earned bonus roll. Otherwise
the turn passes to the next eligible player.

## Doubles and turn order

By default, rolling doubles gives the player another roll if they are still active
after all transfers and landing effects. The player stays in the same round. Each new pair
of matching dice extends the streak, with no limit. Classic mode uses this rule. A roll
of 4 and 4 from start pays 25 units before the player rolls again.

Other modes can treat doubles like any other roll. The player moves by the sum of the
dice, resolves the landing and passes the turn. A mode can also replace the move with
a direct transfer, a trip to jail or elimination. For example, a mode can eliminate
the player on the third consecutive double. If one active player remains, they win
immediately.

A regular handoff resets the streak. The engine follows seating order and passes over
eliminated players. Each wrap from the last seat to the first starts a new round, even
when the first player has been eliminated.

A mode can give a player a pending skip. The player stays active and keeps any bonus rolls.
They miss their next regular turn. Further skips received before that turn have no extra
effect. The classic preset has no cell that assigns a skip.

## Surrender and victory

The turn owner can choose `surrender` while waiting to roll, buy or pay. If a bill is open,
the creditor receives the smaller of the amount due and the player's available cash.
For example, a player who owes 15 units and has 8 pays 8. The bill then closes.

The player gives up all properties, loses any pending bonus roll and leaves play.
Any cash left stays on the eliminated player's balance. The last active player wins
immediately, even with zero cash. Otherwise the next eligible player takes the turn.
Everyone can see the winner, and the finished match accepts no further actions.
