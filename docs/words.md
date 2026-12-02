# Words for Video Review

What things are called in Video Review (https://video.techies.tools, or `python server.py` on this computer), so code, screens, docs and messages to Lex use his words. Read it before naming anything a person sees, writing a doc, or messaging Lex. Taken from the screens (`web/index.html`, `web/*.js`), `docs/REVIEWING.md`, `docs/video-workflow/CUT-CHECKS.md`, the scene and take scripts (`scripts/video/`) and the MCP tools (`mcp_server.py`, `cloud/worker.js`), 2026-12-02 (TOOLS-516). Add a word here when a step brings in a new thing a person sees; Lex's choice of a word stands until he changes it.

Each line: **the word on screen or in speech** — what it means. *Not:* words to avoid for it. `code:` the name the code uses, where it differs or helps.

## The video and the library

- **video** — one recording in the library, shown under its title. *Not:* file, project, media (in screens and messages). `code:` `video`, `videoId`.
- **version** — one exact edit of a video (a new render is a new version). The comments belong to the version they were made on. *Not:* revision, copy, build. `code:` `version`, the video's `id` and `label`. Careful: `revision` in the code is the transcript's, not the video's.
- **library** — the list of videos under the video's title ("Choose a video"). It searches titles and transcript words. *Not:* catalog, gallery, list of projects. `code:` `library`, `library-panel.js`.
- **Add video** — bring a video in from this computer. It plays here and is never uploaded. *Not:* upload, import (import is for transcripts and backups).
- **remove from the list** — the menu item "Remove this video from the list". It only archives the entry; the recording is never deleted. Archived videos show under **Removed videos** and can be restored. *Not:* delete (in screens and messages). `code:` `archived`.
- **backup** — "Download backup of all reviews" and "Import backup…": comments, transcripts and removed entries, never the video itself. *Not:* export (export means the comments or the cut list, below).

## The transcript and the words

- **transcript** — the word-timed text of the video, shown under the player, always with every original word. It comes from the transcript Lex already has (HappyScribe); the app never transcribes. *Not:* captions, subtitles (those are separate files), script (the script is written before recording). `code:` `transcript`.
- **word** — one timed word of the transcript. Click one to jump there; drag across words, or click then Shift+click, to select them. `code:` `words`, word `id` (`W5`).
- **pause** — a stretch of quiet between words, shown when it is at least the **Pauses ≥** setting. A short pause can be selected, cut and restored like words. *Not:* gap, silence (in screens; the cut checks say silence for a stretch of sound level, below). `code:` `kind: pause`.
- **selection** — the words or pause the person has picked; it opens the edit bar. *Not:* highlight, range (range is the two times of a comment).
- **struck-through words** — words that are cut in this review: they stay in the transcript, struck through and dim. Click one to bring just that word back. *Not:* deleted text, hidden words, removed words (in new screens). Known mismatch: the Delete and Restore tooltips still say "remove the selected words" and "deleted words"; change them when those tooltips are next touched.
- **Removed in Resolve** — blocks of the original recording's words that are not in this version any more (missing speech, trimmed pauses). They use the original recording's clock. *Not:* deleted in Resolve, cut in Resolve.
- **original** — the whole source recording, as opposed to the version being reviewed. *Not:* raw, master. `code:` `original`, `source`, `sourceSpans`. The edit bar shows "Original" with the time when the selected words are from the original recording.
- **review file's clock** — the time as the version plays, which is not the original recording's time. Comments and pins use it. *Not:* timeline time, local time. `code:` review-file milliseconds (`startMs`, `endMs`), against source frames (`sourceStartFrame`).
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

## The waveform and listening

- **listening view** — the starting view: picture hidden, bigger words, controls pinned below. **Show video** brings the picture back. *Not:* audio mode, transcript mode. `code:` `toggleTranscriptView`.
- **waveform** — the picture of the sound, built in the browser with **Build waveform**; it replaces the seek bar while on. Heights are for reading, not a loudness meter. *Not:* audio graph, spectrogram.
- **handles** — the purple **Cut start** and orange **Cut end** on the waveform; drag them, or use the arrow keys, to set the cut by hand. *Not:* sliders, markers, pins (pins are comments).
- **loudness** — how loud the sound is over time, measured once per video and used to place the cut edges on real pauses. *Not:* volume, level.

## Comments and the agent

- **comment** — a note pinned to one frame or a range, with replies. It can be resolved or reopened. *Not:* annotation, ticket, issue. "Note" is allowed only for the edit bar's text (below). `code:` `comment`, `list_comments`.
- **note** — the words typed for the agent in the edit bar (placeholder "Tell the agent what to change…"); Enter saves it as a comment. The edit bar's note and a plain comment are both comments in the list. `code:` `editRequest`.
- **pin** — the marker of a comment on the seek bar. *Not:* flag, bookmark (flag is a different thing, below). `code:` `pins`.
- **Resolved / Open** — the two filters of the comment list. A comment is resolved when it is fixed; it can be reopened. *Not:* Done, Closed, Archived. `code:` `resolve_comment`, `reopen_comment`.
- **Ask agent** / **For agent** — a comment written as a change request for the agent; the list marks it **For agent**. *Not:* prompt, task, ticket. `code:` `agentRequest` (type `change`, `instruction`, `quote`).
- **agent** — the person's own AI, connected over MCP ("Connect agent"). The app never calls an AI itself. *Not:* assistant, bot, copilot. `code:` agent, `mcp_server.py`.
- **connection prompt** — the text "Copy connection prompt" gives, with a private token, to paste into the agent. *Not:* invite, link, API key. Keep the tab open while the agent works. **Disconnect agents** revokes every token.
- **Export comments for this version** — downloads the comments with frame numbers and original-source ranges. *Not:* backup, report.

## Scenes and takes (recording)

- **take** — one recording attempt of a scene, a file `take-NN.mkv`. It belongs to recording, not to the editor. *Not:* clip, shot, attempt, recording (as the unit), version (a version is an edit). `code:` `take`, `takes`, `take_intake.py`.
- **retake** — another take of the same line after a failed one. In the transcript a quiet "again" with a pause around it marks one; the failed try and the "again" are cut. *Not:* redo, second try, re-record. `code:` the cutter calls the failed tries "retakes".
- **scene** — one numbered section of the script (`### **2 · TITLE · 02:00**`) and its takes. Sections without a number (PREP, the hook) are not scenes. *Not:* shot, chapter, clip (a shot is B-roll in the script editor). `code:` `scene`, `scenes.json`.
- **star** — Lex's pick of a take. *Not:* favorite, like, rating. `code:` `star`.
- **favorite** — the computer's pick of a take: the one that passes the most sound checks, the newest on a tie. A scene with one take, or with no sound data, has none. It is never saved as the star. *Not:* best, top. `code:` `favorite`.
- **best take** — the take the rough cut uses: Lex's star if he set one, else the newest take, unless the newest ends early or has a long pause while an older take is clean; then the newest clean older take. The favorite is never used. `code:` `best`.
- **sound check** — three free checks on a take: **ends early** (it stops mid-word), **length off** (not close to the other takes), **long pause** (a long silence in the middle). *Not:* QC, validation. `code:` `ends_early`, `length_off`, `long_pause`.
- **flagged** — a scene where the newest take sounds worse than an older clean one, so the older take was chosen and Lex should look. `code:` `flagged`.
- **rough cut** — the first cut list built from the best take of every scene, in script order. *Not:* assembly, draft cut. `code:` `rough_cut.py`.
- **overview page** — the saved page of a video's scenes with their takes, where Lex stars takes. *Not:* dashboard, board. `code:` `overview_page.py`.
- **take cutter** — the program that reads the transcript (and the script) and proposes a cut: it drops failed tries and keeps the last complete take. `code:` `cut-takes.py`.
- **paper edit** — what the take cutter writes for Lex to read and approve before anyone builds a timeline or renders: what was removed and why, what he decides, the ad-libs and every join. *Not:* report, summary, plan. `code:` `paper-edit.md`.
- **ad-lib** — a line Lex said that is not in the script and that no later take replaces. It is left in and listed. *Not:* off-script, improvisation.
- **demo** — a stretch marked as a screen demo with no speech; the cutter never cuts it. `code:` `--demo`.

## In Resolve

- **Resolve** — DaVinci Resolve Studio, where the final editable cut stays. *Not:* DaVinci, the NLE, the editor.
- **A-CUT — working** — the timeline the cut-to-review step builds in Resolve, with a marker on every join (red = a problem, yellow = look).
- **review video** — the MP4 rendered from the cut for Lex to review. *Not:* export, proof, preview (a preview is the cuts in the browser). `code:` `renders/<slug>/<version>/`.
- **approval** — Lex's word on this exact cut list; a cut list that changed after it is refused. `code:` `approval.json`.

## Words to avoid everywhere

- Explainer words and toasts: the screen shows what happens where it happens (the house rule). The app has one toast for the changes it announces; do not add more.
- Internal names in messages to Lex: Durable Object, SHA, fingerprint, keepRanges, draftEdits, MCP, token. Say what he sees instead.
- "Edit" for a cut. In this tool an edit is a whole new version; a cut is one removal in a version.
