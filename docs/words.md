# Words for Video Review

What things are called in Video Review (https://video.techies.tools, or `python server.py` on this computer), so code, screens, docs and messages to Lex use his words. Read it before naming anything a person sees, writing a doc, or messaging Lex. Taken from the screens (`web/index.html`, `web/*.js`), `docs/REVIEWING.md`, and the MCP tools (`mcp_server.py`, `cloud/worker.js`), 2026-12-02 (TOOLS-516). Add a word here when a step brings in a new thing a person sees; Lex's choice of a word stands until he changes it.

Each line: **the word on screen or in speech** — what it means. *Not:* words to avoid for it. `code:` the name the code uses, where it differs or helps.

## The video and the library

- **Suite switcher** — the **Techies apps** button at the top left. Open it to switch apps or choose a light, dark or system theme. `code:` `techies-suite`.
- **Preview** — the test site, shown with the first eight characters of its Git commit. *Not:* video version, preview cut. `code:` `preview-version`.
- **video** — one recording in the library, shown under its title. *Not:* file, project, media (in screens and messages). `code:` `video`, `videoId`.
- **version** — one exact edit of a video (a new render is a new version). Open comments move to the newest version; done comments stay with the version they were made on. *Not:* revision, copy, build. `code:` `version`, the video's `id` and `label`; an older version has `versionOf`, the id of its video. Careful: `revision` in the code is the transcript's, not the video's.
- **Versions** — the list behind the "Version 2" button, newest first, shown once a video has two versions. The button takes the accent colour while an older version is open; the top row goes back to the newest. *Not:* history, revisions. `code:` `versionPicker`, `versionSelect`, `versionsOf`.
- **library** — the list of videos under the video's title ("Choose a video"). It searches titles and transcript words. *Not:* catalog, gallery, list of projects. `code:` `library`, `library-panel.js`.
- **Studio Helper** shows renders from **04 Edit project** and **01 Final** in the selected video folder. Open a render to review it with its matching transcript.
- **Add video** — bring a video in from this computer. It plays here and is never uploaded. *Not:* upload, import (import is for transcripts and backups).
- **remove from the list** — the menu item "Remove this video from the list". It only archives the entry; the recording is never deleted. Archived videos show under **Removed videos** and can be restored. *Not:* delete (in screens and messages). `code:` `archived`.
- **backup** — "Download backup of all reviews" and "Import backup…": comments, transcripts and removed entries, never the video itself. *Not:* export (export means the comments or the cut list, below).
- **demo** — a short example video with ready-made comments and a transcript, behind **Try the demo**. Changes stay in that browser tab. **Start the demo again** puts it back as it was; **Leave demo** returns to your own videos. *Not:* tutorial, tour, sample project, test site (that is Preview). `code:` `demo`, `?demo`.

## The transcript and the words

- **transcript** — the word-timed text of the video, in the **Text** panel, always with every original word. It comes from the transcript Lex already has (HappyScribe); the app never transcribes. *Not:* captions, subtitles (those are separate files), script (the script is written before recording). `code:` `transcript`.
- **word** — one timed word of the transcript. Click one to jump there; drag across words, or click then Shift+click, to select them. `code:` `words`, word `id` (`W5`).
- **pause** — a stretch of quiet between words, shown when it is at least the **Pauses ≥** setting. A short pause can be selected, cut and restored like words. *Not:* gap, silence (in screens; the cut checks say silence for a stretch of sound level, below). `code:` `kind: pause`.
- **selection** — the words or pause the person has picked; it opens the edit bar. *Not:* highlight, range (range is the two times of a comment).
- **struck-through words** — words that are cut in this review: they stay in the transcript, struck through and dim. Click one to bring just that word back. *Not:* deleted text, hidden words, removed words (in new screens). Known mismatch: the Delete and Restore tooltips still say "remove the selected words" and "deleted words"; change them when those tooltips are next touched.
- **Removed in Resolve** — blocks of the original recording's words that are not in this version any more (missing speech, trimmed pauses). They use the original recording's clock. *Not:* deleted in Resolve, cut in Resolve.
- **original** — the whole source recording, as opposed to the version being reviewed. *Not:* raw, master. `code:` `original`, `source`, `sourceSpans`. The edit bar shows "Original" with the time when the selected words are from the original recording.
- **review file's clock** — the time as the version plays, which is not the original recording's time. Comments and markers use it. *Not:* timeline time, local time. `code:` review-file milliseconds (`startMs`, `endMs`), against source frames (`sourceStartFrame`).
- **Follow playback** — keeps the playing word in the middle of the transcript. *Not:* auto-scroll, sync.

## Cuts

- **cut** — a stretch removed from the preview, shown by struck-through words and a greyed waveform. "The cut" (as in **Play whole cut**, the cut list, the cut in Resolve) is the whole edited result with every cut applied. A cut is a preview: the video file and the Resolve timeline are not touched until an agent applies it. *Not:* trim, delete (in messages), edit, removal (in screens). `code:` `draftEdits` (the list of cuts), `cuts`; a cut's `kind` is `words` or `pause`.
- **Delete** — the edit bar's main button: it makes one cut of the selected words or pause. Backspace or Delete does the same when the box is empty. *Not:* Remove, Cut (as the button's name).
- **Undo cut** — takes the last cut back (Ctrl+Z does the same). `code:` `takenIn` lists the earlier cuts a cut replaced, kept only for Undo.
- **Restore** — the edit bar's first button on words that are all cut: it brings them back. *Not:* Undelete, Revert, Reinstate.
- **Request restore in Resolve** — asks the agent to bring back words that were already cut in Resolve, with that source range. *Not:* Undo in Resolve.
- **cut list** — the file of the cuts, from **Export cut list**, that is applied to the same editable Resolve timeline. It also lists the join fade. *Not:* EDL, edit list, XML. `code:` `cutlist.json`, `segments`, `audioFadeMs`.
- **Cuts on / Cuts off** — the switch among the player controls. On plays the cut (removals skipped); off plays the original straight through. *Not:* Skip mode, Preview mode.
- **Play whole cut** — plays from the first kept frame with every cut skipped. *Not:* preview all, play edit.
- **Hear cut** — plays the sound around the cut being tried and skips the cut, without saving it. *Not:* audition (in screens), preview cut. `code:` `auditionWaveformCut`.
- **join** — the place where two kept stretches meet after a cut. It fades out and back in over the join fade (`audioFadeMs` in `web/cut-preferences.json`, 15 ms today). *Not:* seam, splice, transition. `code:` `join`, `join-fade.js`.
- **join check** — the AI's first look at every join (cut inside a word, clipped word, tight gap) before Lex listens. No flag does not mean clean: Lex listens second. `code:` `join-check.py`.
- **keep range** — a stretch of the original recording that stays in the version, in playing order. *Not:* segment, region (in messages). `code:` `keepRanges` (frames); the cut list calls the same thing `segments`.

## The player

- **speed menu** — the speed button among the player controls (it shows the speed playing, such as `1×`) opens a menu of exactly three speeds: 0.5×, 1× and 2×, with a tick on the one playing. A new video starts at 1×. *Not:* rate, tempo. `code:` `#speed`, `#speedMenu`, `SPEEDS` in `web/player-settings.js`; docs/adr/0006.
- **Player settings** — the gear among the player controls. Its menu holds the four choices below, each with a tick on the one in use; they stay in this browser. *Not:* preferences, options. `code:` `#settingsBtn`, `#settingsMenu`, `techies-review-player` in this browser's storage.
- **Arrow keys step** — "1 frame" or "1 second": how far ← and → move the playhead. The arrow keys inside the transcript and on the waveform handles keep their own meaning, and `,` and `.` always step one frame. `code:` `arrows: frame | seconds`.
- **Time** — "Min:sec" (the start, such as `1:02.500`) or "Frames" (the frame number, with the length as `1860 frames`): how the player's clock shows the time; the small line under it shows the other one. Comment times keep min:sec. `code:` `time: clock | frames`.
- **Theater** — a bigger picture inside the page, without full screen: only Video and Timeline show. It leaves the saved layout alone, asking for another panel ends it, and it is not offered at phone width. *Not:* cinema mode, wide mode. `code:` `body.theater`.
- **Full screen** — Video and Timeline on the whole screen; in the settings menu and as the icon at the end of the player controls. *Not:* fullscreen mode, maximise.

## The panels

- **panel** — one of the four parts of the screen: **Video**, **Timeline**, **Text** and **Comments**. Drag its name to move it: the middle of another panel makes tabs, an edge puts it beside. The x hides it. *Not:* pane, window, widget, dock. `code:` `.panel[data-panel]`, `panels.js`, `panel-layout.js`; docs/adr/0008.
- **tab** — the name of a panel that shares its place with another; click it to see that panel. `code:` `.panel-tab`.
- **line between panels** — drag it, or use the arrow keys on it, to give one panel more room. *Not:* splitter, divider, gutter. `code:` `.seam` (in the code only; on screen and in messages a *join* is not a seam either).
- **Panels** — the menu in the top bar with a tick for every panel that is on. Click a name to hide the panel or bring it back where it was. *Not:* View menu, Window menu. `code:` `#panelsMenu`.
- **Reset layout** — puts the panels back in the first layout, with the comments as a side panel. *Not:* restore (that is for cut words), default view. `code:` `#resetLayout`.
- **layout** — where the panels sit, how big they are and which are hidden. This browser remembers it, one for a wide screen and one for a phone. *Not:* workspace, view. `code:` `techies-review-panels` in this browser's storage.
- **side panel** — where Comments sits in the first layout: the column on the right, which slides away when hidden. Writing a comment brings it back. *Not:* sidebar, drawer (in screens and messages). `code:` `#sidePanel`.

## The waveform and listening

- **listening view** — working by ear: the Video panel hidden, so the words get its room and grow with it. The **Panels** menu brings the picture back. *Not:* audio mode, transcript mode. `code:` `panels.isOnScreen('video')` is false.
- **waveform** — the picture of the sound. The Timeline panel starts with the seek bar and comment markers. Turn on **Waveform** and the browser builds it for each video. **Retry** appears if the build fails. Heights are for reading, not a loudness meter. *Not:* audio graph, spectrogram.
- **handles** — the purple **Cut start** and orange **Cut end** on the waveform; drag them, or use the arrow keys, to set the cut by hand. *Not:* sliders, markers (markers are comments).
- **loudness** — how loud the sound is over time, measured once per video and used to place the cut edges on real pauses. *Not:* volume, level.

## Comments and the agent

- **comment** — a note pinned to one frame or a range, with replies. It can be resolved or reopened. *Not:* annotation, ticket, issue. "Note" is allowed only for the edit bar's text (below). `code:` `comment`, `list_comments`.
- **note** — the words typed for the agent in the edit bar (placeholder "Tell the agent what to change…"); Enter saves it as a comment. The edit bar's note and a plain comment are both comments in the list. `code:` `editRequest`.
- **marker** — a comment on the timeline. L means Lex and AI means the agent. An … marker groups nearby comments; open it to choose one. `code:` `pins`.
- **Labels** — Edit, Graphics, Important, Music and SFX. Choose several while writing or change them on a comment. **All labels** filters the list. `code:` `labels`, `set_comment_labels`.
- **Send** — save the comment at the moment or range shown on the time chip. Open the chip to change the time or choose **Ask agent**.
- **The AI wants to open …** — the line above the panels when an agent asks to open a video while words are not saved yet. **Open** goes there and keeps the words with their version; **Not now** stays. *Not:* notification, alert. `code:` `wanted`, `#agentWants`.
- **Saved now / Your words** — the two texts of a comment that changed elsewhere while it was edited. **Save your words** or **Keep the saved text** decides. *Not:* conflict, merge, theirs, mine (on screen). `code:` `clash`, `textWas`.
- **Resolved / Open** — the two filters of the comment list. A comment is resolved when it is fixed; it can be reopened. *Not:* Done, Closed, Archived. `code:` `resolve_comment`, `reopen_comment`.
- **Ask agent** / **For agent** — a comment written as a change request for the agent; the list marks it **For agent**. *Not:* prompt, task, ticket. `code:` `agentRequest` (type `change`, `instruction`, `quote`).
- **agent** — the person's own AI, connected over MCP ("Connect agent"). The app never calls an AI itself. *Not:* assistant, bot, copilot. `code:` agent, `mcp_server.py`.
- **connection prompt** — the text "Copy connection prompt" gives, with a private token, to paste into the agent. *Not:* invite, link, API key. Keep the tab open while the agent works. The token expires after 7 days without use. **Disconnect agents** revokes every token and blocks the machine connection until Connect agent.
- **Export comments for this version** — downloads the comments with frame numbers and original-source ranges. *Not:* backup, report.

## In Resolve

- **Resolve** — DaVinci Resolve Studio, where the final editable cut stays. *Not:* DaVinci, the NLE, the editor.
- **review video** — the MP4 rendered from a cut for Lex to review. *Not:* export, proof, preview (a preview is the cuts in the browser).

## Words to avoid everywhere

- Explainer words and toasts: the screen shows what happens where it happens (the house rule). The app has one toast for the changes it announces; do not add more.
- Internal names in messages to Lex: Durable Object, SHA, fingerprint, keepRanges, draftEdits, MCP, token. Say what he sees instead.
- "Edit" for a cut. In this tool an edit is a whole new version; a cut is one removal in a version.
