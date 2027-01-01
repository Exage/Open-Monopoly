# Game rules

## Classic mode

The current `classicMode` uses rules version 8. Its fixed `classicPreset` gives each player
100 units of cash. The four cells in order are `start`, `square`, `park` and `bridge`.
The park is the only property in the green group. It costs 60 units and charges 15 units
in rent before improvements. The square and bridge are empty.

Players and spectators can see the board, ownership, balances, positions, turn owner and
any pending purchase, auction, bill or cell choice. The turn owner normally acts. During an
auction or trade the turn stays with its owner while the selected player responds.

## Starting a match

A match needs at least two players with distinct IDs. Their order in the player list determines
the seating order. Every player starts active on the same start cell with the starting cash
specified for the match. All money amounts must be nonnegative safe integers.

Round one begins with the first player in the list. That player receives the first opportunity
to roll the dice. Opening the match consumes no rolls.

### Configurable classic games

The `configurableClassicPreset` starts with 200 units per player on the harbor board.
This board has a start cell and seven properties in three groups. The room can also
select the four-cell classic board or the ten-cell [festival board](#festival-board).
All three boards pay 5 extra units for landing on start.

| Room setting                | Default        | Allowed values                                         |
| --------------------------- | -------------- | ------------------------------------------------------ |
| Minimum and maximum players | 2 and 6        | 2–6 each, with the minimum at or below the maximum     |
| Starting cash per player    | 200            | 0–1,000                                                |
| Board                       | `harbor`       | `harbor`, `classic` or `festival`                      |
| Income per forward lap      | 10             | 0–100                                                  |
| Purchase price and rent     | Printed values | 0–500 each per property                                |
| Starting ownership          | `none`         | `none` or `random-per-player` with 1–3 properties each |
| Auction increment           | 10             | 1–100, or `null` to disable auctions                   |
| Trade proposals per move    | 2              | 0–5, with 0 disabling trades                           |

With a random deal, each player gets one free property in seating order until everyone
has the requested number. The deal leaves players on start with their full cash balance.
No purchase or rent is due during setup. Normal rent rules apply from the first roll.
Three players can receive two properties each on the harbor board, leaving one available
to buy. A request for more properties than the board holds prevents the match from starting.

## Time limits

The fixed classic preset has no time limits. The configurable preset uses the following
defaults. A room can disable all timers, disable individual timers or set each duration
from 1 to 300,000 milliseconds.

| Decision    |    Default | When time runs out                                                       |
| ----------- | ---------: | ------------------------------------------------------------------------ |
| Roll        | 30 seconds | The player leaves the game without rolling.                              |
| Purchase    | 15 seconds | The player declines and an auction starts if enabled.                    |
| Payment     | 60 seconds | The player pays as much of the bill as possible and leaves the game.     |
| Bid         | 15 seconds | The bidder withdraws for the rest of this auction.                       |
| Trade       | 30 seconds | The recipient declines the offer. The owner's previous decision reopens. |
| Cell choice | 20 seconds | The cell applies its default option.                                     |

Leaving the game liquidates the player's holdings and cancels any bonus roll. The last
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

The classic preset pays 10 units each time a forward roll reaches start. On an exact stop,
the player receives the lap income first and the 5-unit landing reward second. On the
four-cell board, rolling 8 from start earns 25 units for two laps and one landing.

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

## Festival board

The festival board adds two cells between the lighthouse and start. It keeps the harbor
properties, prices and rent schedules. Passing either new cell has no effect.

Landing on the **fine** opens a 25-unit bill payable to the bank. Landing on the **raffle**
draws one outcome. The preset fixes the fine, raffle amounts and weights.

| Weight | Chance | Raffle outcome                                                                     |
| -----: | -----: | ---------------------------------------------------------------------------------- |
|      2 |    50% | Receive 30 units immediately.                                                      |
|      1 |    25% | Owe the bank 15 units.                                                             |
|      1 |    25% | Move directly to the park and resolve the landing, including any purchase or rent. |

Each outcome's probability is its weight divided by the total weight. Weights must be
positive safe integers with a combined total of at most 4,294,967,296 (2³²).

Opening a bank bill fixes the amount due, leaves the player's balance unchanged and
pauses the move, including any bonus roll. The player may sell improvements, mortgage
property or arrange a trade to raise funds. The `pay` action transfers the full amount
to the bank. If the player surrenders or runs out of time, the usual
[liquidation rules](#surrender-and-victory) apply.

## Cell choices

A custom cell can pause the move and offer a choice. Only the player who landed can
choose one of the listed options. If the timer expires, the cell uses its designated
default. Saving the match preserves the choice, the original cell and the deadline.

Each cell can remember its own private data between visits. For example, two savings
cells can each hold a different amount. Taking the funds from one leaves the other
unchanged. Players and spectators see the choice and its public effects. The stored
data stays private.

## Buying property and paying rent

Landing on an unowned property opens a purchase decision, even when the player cannot
afford it. With enough cash, the player can use `buy` to pay the quoted price to the bank
and take ownership. Choosing `decline` opens an auction unless the room disabled auctions.
With auctions disabled, the property stays unowned.

Players owe nothing on their own properties or on properties with zero rent. Otherwise,
visiting another player's property opens a bill for the rent assessed at that moment.
Opening the bill leaves both balances unchanged. The `pay` action transfers the full
amount to the owner once. If the visitor lacks the cash, the bill stays open.

While a purchase or payment is pending, the turn stays with the player who landed.
Once the purchase, auction or payment ends, the player takes any earned bonus roll.
Otherwise the turn passes to the next eligible player.

### Rent schedules

The fixed park charges 15 units at level zero and 60, 120 or 180 at levels one through
three. The harbor and festival boards use these schedules.

| Property   | Price | Rent                                                              |
| ---------- | ----: | ----------------------------------------------------------------- |
| Garden     |    40 | 10 base, 20 with the complete group, then 40, 80 or 120 by level  |
| Park       |    60 | 15 base, 30 with the complete group, then 60, 120 or 180 by level |
| Market     |    80 | 4 times the sum of the visitor's dice                             |
| Arcade     |   100 | 5 times the sum of the visitor's dice                             |
| Pier       |   120 | 30, 60 or 90 for one, two or three blue properties owned          |
| Marina     |   140 | 35, 70 or 105 for one, two or three blue properties owned         |
| Lighthouse |   160 | 40, 80 or 120 for one, two or three blue properties owned         |

A room rent override fixes the rent on that property. On green properties it replaces
both level-zero amounts and leaves the improved rents unchanged.

### Managing property

The turn owner can use the following actions on their own properties. Each action leaves
the current decision, its deadline, any pending bonus roll and any assessed bill intact.
After raising enough money the player must still choose `buy` or `pay`.

| Action       | When available                                         | Cash effect                                    |
| ------------ | ------------------------------------------------------ | ---------------------------------------------- |
| `build`      | Before rolling                                         | Pay 40 for one level                           |
| `sell-level` | Before rolling or while deciding whether to buy or pay | Receive 20 per level sold                      |
| `mortgage`   | Before rolling or while deciding whether to buy or pay | Receive 50% of the printed price, rounded down |
| `redeem`     | Before rolling                                         | Pay 55% of the printed price, rounded up       |

Only the green group supports improvements. Building requires the whole group with no
mortgages. The maximum is three levels per property. Build on a lowest-level property
and sell from a highest-level property so levels never differ by more than one.
The owner may build once per group before each roll, including a bonus roll. Selling
neither uses nor restores that allowance. The refund is 50% of the build cost, rounded
down separately for each level.

A mortgage requires a group with no improvements and a positive advance. The printed
price includes any room price override and applies even to a free starting property.
The owner keeps the mortgaged property but earns no rent on it. It still counts toward
the full-set bonus and the number of blue properties owned. For example, mortgaging
the garden keeps rent on the unimproved park at 30 and blocks building on both.

The owner has three rounds to redeem a mortgage. A property mortgaged in round one
becomes unowned at the start of round four, before any turn skips. The former owner
keeps the original advance and receives no further payment.

## Auctions

The first eligible seat after the player who declined can bid the printed price.
`raise` commits the bidder to the displayed price and increases the next price by
the configured increment. `withdraw` takes the bidder out of this auction permanently.
For a 60-unit park with a 10-unit increment, the first two bids are 60 and 70.

The engine goes around the table in seating order, skipping the decliner, eliminated
players, anyone who withdrew, the current high bidder and anyone who cannot afford
the next bid. A pending turn skip has no effect on bidding. The round stays the same.

When nobody can challenge the high bid, the winner pays once and takes the property.
If nobody bid, the property stays unowned. The original player then finishes the move.

## Trades

The turn owner can offer a trade before rolling, during a purchase or while a bill is
open. Both sides must contribute money or property, and the exchange must include at
least one property. Both players must already have the cash they offer. A player can
trade only their own unpledged properties in groups without improvements. The property
that generated an open bill stays with the creditor until that bill closes.

Only the two parties see the terms. The recipient can `accept` to transfer all money
and titles together or `reject` to leave them unchanged. Nobody can start another
trade while the recipient is deciding. The owner then resumes the original decision
with its full time allowance, the same purchase price or bill, and any pending bonus roll.

Both classic presets allow two proposals per move by default. An accepted, rejected or
expired proposal uses one slot. The same limit covers the roll and its landing. The
next regular or bonus roll starts a fresh allowance.

## Doubles and turn order

By default, rolling doubles gives the player another roll if they are still active
after all transfers and landing effects. The player stays in the same round. Each new pair
of matching dice extends the streak, with no limit. Classic mode uses this rule. A roll
of 4 and 4 from start on the four-cell board pays 25 units before the player rolls again.
On the festival board, the same roll lands on the fine. The player must settle the
25-unit bill before rolling again.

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

The turn owner can choose `surrender` while waiting to roll, buy or pay. On surrender or
elimination, the bank refunds all remaining improvements and pays one mortgage advance
per unpledged property. Existing mortgages yield nothing more. If a bill is open, the
creditor receives up to the assessed amount from the resulting balance. For example, a
player with 20 cash, an unimproved garden and an arcade can pay 90 of a 100-unit bill.
The bill then closes.

The player gives up all properties, loses any pending bonus roll and leaves play.
Any cash left stays on the eliminated player's balance. The last active player wins
immediately, even with zero cash. Otherwise the next eligible player takes the turn.
Everyone can see the winner, and the finished match accepts no further actions.
