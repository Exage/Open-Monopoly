# Game rules

## Classic mode

The initial `classicMode` uses rules version 1. Its fixed `classicPreset` gives each player
100 units of cash. The four cells in order are `start`, `square`, `park` and `bridge`.

All players and spectators can see the board, balances, positions and whose turn it is.
Only the active player receives the roll action.

## Starting a match

A match needs at least two players with distinct IDs. Their order in the player list determines
the seating order. Every player starts active on the same start cell with the starting cash
specified by the fixed preset. Starting cash must be a nonnegative whole number.

The board contains exactly one start cell. All other cells are empty. Each cell has a unique ID.

Round one begins with the first player in the list. That player receives the first opportunity
to roll the dice. Opening the match consumes no rolls.

## Rolling the dice

Only the player whose turn it is can roll. The engine rolls two six-sided dice and moves
that player's token forward by their sum, wrapping from the last cell to the first.
Crossing or landing on the start cell leaves balances unchanged.

Each player rolls once per turn, including on doubles. The next player in seating order
then takes the turn. A new round starts when the turn returns to the first seat.
