# The demo is a third backend that lives in one tab

Lex wants to try each new feature on the test site without bringing a video. **Try the demo** on the start screen opens `?demo`, where the page uses a third backend (`web/demo.js`) next to the offline and online ones. It runs the same screens and the same comment rules on a small example.

The demo never opens the real backend. It has no relay, no agent connection and no server calls, and it keeps its comments, transcript and layout in the tab's session storage. Real videos, comments and settings cannot change from inside it. Closing the tab ends it, and **Start the demo again** clears it. The real app keeps words that are not saved in the same storage, under its own name, and the demo leaves those alone. We did not add a demo entry to the real library, because its comments would then appear in backups, in exports and to connected agents.

All the content is in `web/demo-data.js` and one video made by `scripts/make-demo-video.mjs`. The repository is public, so it holds nothing from a client, a sponsor or a private project.

**A feature and its place in the demo land in the same change** (Lex, 2026-12-12). Add an example to `web/demo-data.js` and a check to `tests/demo-browser.mjs`. A demo already open in a tab starts fresh when that content changes.

Evidence comes from TOOLS-605, `tests/demo.test.mjs` and `tests/demo-browser.mjs`.

The demo includes two review files: `shapes.mp4` (20 seconds) and `shapes-v1.mp4` (18 seconds). Rebuild the older file from the latest with:

```sh
ffmpeg -y -i web/demo/shapes.mp4 -t 18 -c:v libx264 -crf 24 -preset slow -c:a aac -b:a 96k -movflags +faststart -map_metadata -1 web/demo/shapes-v1.mp4
```
