# The kitchen

Run `scripts/agents/kit rulebook`: it prints the kitchen rulebook, every station from idea to
release, who decides, and the builder and reviewer pins. It has two parts:

- **The shared rulebook,** the same for every project, with the kit (`docs/kitchen.md` in the Agent Kit).
- **This project's extras,** which win where they differ: [docs/agents/kitchen-extras.md](kitchen-extras.md)
  (named by `rulebookExtras` in `scripts/agents/kit.json`).

A change to the shared kit is a card on the Orbit board, built in the Agent Kit repo: a lead
writes it (a builder asks its lead to) and goes on with this project's work.
