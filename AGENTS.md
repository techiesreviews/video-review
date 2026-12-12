# Agents

Kitchen rulebook: `scripts/agents/kit rulebook` (stations, who decides, builder and reviewer pins).
Words: [docs/words.md](docs/words.md) lists what things are called in Video Review (Lex's words, words to avoid, code names). Read it before naming anything a person sees, writing a doc, or messaging Lex.
Glossary and decisions: [GLOSSARY.md](GLOSSARY.md) names the ideas in Video Review, and [docs/adr/](docs/adr/) holds the decisions behind them. Read both before changing how something works. When Lex settles something, put words a person sees in docs/words.md, ideas in GLOSSARY.md, and decisions in docs/adr/.
Demo: when you add or change something a person sees, add it to the demo in the same change ([web/demo-data.js](web/demo-data.js), [docs/adr/0010](docs/adr/0010-the-demo.md)).
Agent commands: `scripts/agents/kit --help`; `scripts/agents/kit <command> --help` for one.

## Messages to Lex
<!-- messages-to-lex:start v1 -->
- Only what matters to him. Start with the question, or what he must do (test, do or answer).
- Add a recommendation when it fits.
- Caveman style, short bullets, plain words (he is not technical). He asks if he wants more context.
- Leave out internal process (review rounds, waivers, SHAs, file paths) unless he must act on it.
- Example: "Keep the old export button or remove it?" / "Both do the same." / "Recommend: remove it."
<!-- messages-to-lex:end -->

Review loop: `scripts/agents/kit rulebook`, section "Review loop" (3 fix rounds, 5 only for risk; stop when only nits are left; one reviewer; a findings ledger in the PR).
