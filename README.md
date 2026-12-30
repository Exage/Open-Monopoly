# Open Monopoly

Open Monopoly is a multiplayer board game for the browser. The project currently has a basic directory structure.

## Apps and packages

| Directory                                     | Purpose                                                   |
| --------------------------------------------- | --------------------------------------------------------- |
| [apps/web](apps/web/)                         | Next.js web client                                        |
| [apps/server](apps/server/)                   | Game server and MongoDB integration                       |
| [packages/contracts](packages/contracts/)     | Types and message formats shared by the client and server |
| [packages/game-engine](packages/game-engine/) | Match state and reusable game mechanics                   |
| [packages/game-modes](packages/game-modes/)   | Mode-specific rules, boards, and presets                  |

## Documentation

- [Game rules](docs/game/README.md)
- [Architecture](docs/architecture/README.md)
- [Design](docs/design/README.md)
- [Development](docs/development/README.md)
