# Video, Timeline, Text and Comments are movable panels

Lex tried the prototypes (TOOLS-582) and picked flush panels that he can move, resize, stack as tabs and hide. This replaces the part of docs/adr/0005 that kept the layout fixed until he chose. The first layout keeps the comments as a side panel that slides away, so the app looks familiar until someone moves something, and Reset layout always leads back to it. The top bar is not a panel and never moves.

The layout is a small tree of rows, columns and tab stacks, written here in plain code instead of with a docking library. The app has no build step and no framework, and the whole tree is one file of pure functions (`web/panel-layout.js`). The panels stay where they are in the page and only get a new position, because moving a video element in the page stops it and loses its place. A hidden panel stays in the tree, which is how it comes back where it was.

A wide screen and a phone each remember their own layout, in this browser only. Theater and full screen show Video and Timeline for the moment and never change the saved layout.

Evidence: Orbit cards TOOLS-582 (the prototypes and Lex's choice) and TOOLS-600 (this step). `tests/panel-layout.test.mjs` and `tests/panels-browser.mjs` hold the behaviour.
