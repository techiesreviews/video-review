# Video Review

Review a video through its words: seek from the transcript, select a phrase, remove it from a reversible
preview cut, or leave a timestamped request for an editing agent. The final editable cut can stay in
DaVinci Resolve. [Reviewing and applying changes](docs/REVIEWING.md) explains the workflow.

The library searches video titles and transcript phrases. Removing an entry archives it without deleting
the recording. Comments, transcripts and recordings stay private; this repository contains the app code.
The optional production workflow and per-video assets on the creator's workstation are separate from this public app.

**Panels:** Video, Timeline, Text and Comments are panels you can move, resize, stack as tabs and hide. The browser
remembers the layout, and **Reset layout** returns to the first one.

**Listening view:** hide the Video panel, follow larger words in the centre of the transcript, and show pause lengths.
The **Panels** menu brings the picture back. [How it works](docs/REVIEWING.md#listen-and-edit-through-the-words).

The Timeline panel starts with the seek bar and comment markers. Turn on **Waveform** to see the sound instead.
Your browser remembers the choice and builds the waveform locally for each video you open while it’s on.
Drag the handles or move them one frame at a time, then use **Hear cut** to listen to the join.

You can cut words with **Waveform** off. Drag, or click then Shift+click, to select whole words for one cut.
Cut words stay in place, struck through. Click one to bring it back. Cuts use pauses in the sound when measured
and transcript word times otherwise. In the export, each join fades over
15 ms on the kept side. The preview's fade ends 20 ms before each cut, so the player's clock lag
lets no cut sound through. Attached source words also reveal earlier Resolve
removals and support precise restoration requests without mixing the source and review clocks.

Leave precise, timestamped comments on a video edit, like Loom, and let an AI agent work through them with you. Pause anywhere, type, press Enter; the comment is pinned to that exact frame. The agent reads your comments with frame numbers and original-source mapping, replies in the thread, asks when something is unclear, resolves what it fixed and announces new cuts.

**Try the demo** on the start screen opens a short example with comments, labels and a transcript. Your changes stay in that tab, apart from your own videos. To begin again, choose **⋯ → Start the demo again**.

There are two ways to run it. They share the same interface.

## Online: video.techies.tools

Open **https://video.techies.tools** in Chrome or Edge. No account, nothing to install.

- **Add video** (or drop a file on the page). It plays locally and is never uploaded. The app reuses a remembered file handle, or a private browser copy when available, after refresh. Browser permissions and storage limits can still require you to choose the file again.
- Comments are stored in this browser. **⋯ → Download backup** saves them; **Import backup** restores them in another browser.
- **Connect agent** copies a prompt for Claude Code or Codex with a private connection token. Paste it into the agent. The token stops working after 7 days without use; every use starts the 7 days again. Choose **Connect agent** again for a new one. The button shows the agent once it connects. Keep the tab open while the agent works: its changes go through your tab, like the [Native Site Editor](https://github.com/techiesreviews/native-site-editor)'s agents.
- **Disconnect agents** revokes every token and deletes what was shared with them. It also blocks the machine connection (below) until you choose **Connect agent** again.

What leaves your computer: only while an agent is connected, your tab shares comments (including selected transcript quotes and edit requests) and video details (titles, file names, sizes, frame rates) with this session's Cloudflare Durable Object so the agent can read them. A connected agent can request an attached transcript through `get_transcript`; full transcripts are not part of the automatic context updates. The agent's replies pass through the session. Video files never leave your computer. The agent works on its own local copy of the video (the same file name), so it should run on the computer that has the files.

The transcript's **Import transcript** button accepts existing HappyScribe word-level JSON or this workflow's
derived word document. It never starts a transcription. `set_transcript` lets an agent attach those same
timings through MCP; `get_transcript` reads them back. Browser backups include transcripts and removed
review entries. Removing a video only archives its review entry; the recording is not deleted.

The agent's tools: `list_videos`, `list_comments`, `get_comment`, `wait_for_comments` (watch for new comments, answers and label changes), `get_change` (how a change ended that your tab needed longer for), `reply_to_comment`, `resolve_comment`, `reopen_comment`, `add_comment`, `set_comment_labels`, `register_video` (announce a different video; you are asked to open the file. Renders of review fixes replace the reviewed file under the same name; the old file is renamed and stays in the Versions list) and `open_video` (switch your tab to a version, at a time or on a comment). When the agent replaces the open video's file, your tab loads the new render at the same moment, without a page refresh. `list_videos` also tells the agent which version you have open and where your playhead is.

[Try the test site](https://preview-video.techies.tools/) or read [how preview, release and rollback work](docs/preview.md).

### Deploy your own

The online app is a Cloudflare Worker (`cloud/worker.js`) that serves `web/` and hosts the MCP endpoint at `/mcp`, with one Durable Object per browser session. It runs on Cloudflare's free plan.

```sh
npx wrangler login
npx wrangler deploy
```

`wrangler.jsonc` routes `video.techies.tools`; change the `routes` pattern to a domain in your Cloudflare account. `npx wrangler dev` runs it locally at http://127.0.0.1:8787.

### Machine connection

**Connect agent** keeps at most five agent connections per session, including prompts waiting for an agent. When all five places are taken, a new one pushes out the oldest unused prompt, or the oldest agent when there is none. An agent that must stay connected without anyone pressing Connect agent (the fleet's bridge) uses a machine token instead: it does not count toward the five and is never pushed out. **Disconnect agents** blocks it until Connect agent is chosen again ([docs/adr/0007](docs/adr/0007-a-machine-connection-for-the-fleet.md)).

Set the admin key once, as a Worker secret of at least 32 characters: `npx wrangler secret put MACHINE_ADMIN_KEY`. Without it the route answers 401 to everyone. Then mint, and later renew, the token:

```http
POST /api/machine-token
Authorization: Bearer <MACHINE_ADMIN_KEY>
Content-Type: application/json

{"session":"<the 64 hex digits after vr_ in any token of this session>"}
```

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{"status":"ok","token":"vr_<session>_<secret>"}` | The new machine token; send it to `/mcp` as `Authorization: Bearer <token>`. The previous machine token stops working. |
| 409 | `{"status":"blocked"}` | The reviewer chose Disconnect agents. Renew again after they choose Connect agent. |
| 401 | `{"status":"unauthorized"}` | The admin key is wrong or missing, or the Worker's `MACHINE_ADMIN_KEY` is missing or shorter than 32 characters. |
| 400 | `{"status":"bad-request"}` | The body has no 64-hex-digit `session`. |
| 404 | `{"status":"unknown-session"}` | No browser has opened this session. |

Renew when `/mcp` answers 401. A machine token also expires after 7 days without use; that does not block it, so a renew works at once. The token is only in the 200 answer; the Worker keeps a SHA-256 of it, never the token or the admin key, and logs neither.

## Offline: on this computer

### Run

Requires Python 3.11 or newer and a browser that supports the video's codec.

```sh
python server.py
```

Open **http://127.0.0.1:8879**. The server binds only to loopback.

On Windows, double-click **Open Video Review.cmd**. The launcher looks for an installed Python interpreter and can also use Resolve's bundled Python. Set `VIDEO_REVIEW_PYTHON` to an interpreter path to choose one explicitly.

For another port or data directory:

```sh
python server.py --port 8880 --data-dir /path/to/private-review-data
```

The Windows launcher uses `VIDEO_REVIEW_PORT` and `VIDEO_REVIEW_DATA_DIR` if set.

### Add your videos

The server creates an empty `data/` directory on first run. Configure `data/manifest.json` using [the example](examples/manifest.example.json). This directory is ignored by Git.

Each entry describes one exact video version:

- `id`: a unique stable ID, such as `episode-1`. The newest version of a video keeps it.
- `title` and `label`: the display name and version label.
- `path`: an absolute path to a local video; Windows JSON paths need escaped backslashes, or use forward slashes.
- `fps` and `durationMs`: frame rate and duration in milliseconds.
- `fingerprint`: the file's SHA-256 hash, or a name of your own for this version. It travels with exported comments. `open_video` with a new duration or `keepRanges` replaces a name with the hash. Leave it out and the app fills in the hash, which also finds a renamed file more reliably.
- `versionOf` and `version`: only on an older version, the ID of its video and its number. The app writes them when a new render comes in.
- `keepRanges`: retained `[startFrame, endFrame)` ranges from the original source, in edited playback order. For an uncut 60-second video at 30 fps, use `[[0, 1800]]`.

Videos stay in their original locations. A fix to the same reviewed video uses the same entry and file name:
render to a temporary file, rename the old review copy as a backup, then move the finished file into place.
Announce its actual duration and source keep ranges with `open_video`; comments follow their stored source
anchors. Register a new entry only for a genuinely different video. Never replace the original recording.

The render before it stays in the video's **Versions** list, with its transcript, its preview cuts and the comments marked done on it.
When the length or cuts changed, send the new render's own transcript with `set_transcript` after `open_video`.
The app finds its renamed file in the same folder, by its hash or else by its size and time, so keep it there,
or pass its new place to `open_video` as `previousPath`.

### Leave comments

Pause anywhere and type in **Leave a comment…**. The time chip shows the frame or range. Choose any labels you need and press Enter or **Send**. Click a timeline marker (**L** for Lex, **AI** for the agent) or its comment to jump back.

Use **Labels** on a saved comment to change its labels. **All labels** lets you narrow the open or resolved list to Edit, Graphics, Important, Music or SFX. Older comments start with no labels.

- C (or N): comment on the current frame.
- Space / K: play or pause. Left / right, or comma / period: step one frame. J / L: move five seconds.
- I then O: mark a range, then type the comment. Esc clears it.
- Click the time chip in the comment box to type an exact start and end. Times accept `h:mm:ss.mmm`, `m:ss.mmm` or seconds.
- Enter posts; Shift+Enter adds a new line.

Comments keep millisecond timestamps; picture precision remains limited to the video frame rate (about 33.3 ms at 30 fps). Hover a comment to edit or delete it, and use the check circle to resolve or reopen it.

### Let your AI editor work through the comments

`mcp_server.py` is an MCP server that gives your coding agent direct access to the review. It reads the same `data/` folder as the app, so the AI's replies appear under your comments within a few seconds and a toast says what changed. You can answer in the same thread with **Reply**.

Register it once with Claude Code (user scope makes it available in every project):

```sh
claude mcp add video-review --scope user -- python /path/to/video-review/mcp_server.py
```

Use the full path to your Python if `python` is not on your PATH. Add `--data-dir /path/to/data` after `mcp_server.py` if you use a custom data directory, and set `VIDEO_REVIEW_PORT` if the app is not on 8879. Then ask the agent something like *"Work through my open video review comments."*

The agent gets these tools:

| Tool | What it does |
| --- | --- |
| `list_videos` | The videos in the library, each as its newest version, with file paths, fps, duration and comment counts. `olderVersions` holds the versions before it. |
| `list_comments` | Open (or resolved, or all) comments with labels, timecodes, frame numbers, original-source frames and reply threads. |
| `get_comment` | One comment and its thread. |
| `reply_to_comment` | Ask you a question or report progress; the comment stays open. |
| `resolve_comment` | Mark a comment done with a short summary of what changed. |
| `reopen_comment` | Reopen a resolved comment, optionally with a reason. |
| `add_comment` | Flag a moment or range for you to check, with optional `labels`. |
| `set_comment_labels` | Replace a comment’s `labels` by `commentId`. Send an empty list to clear them. |
| `register_video` | Add a different video under a new id so you can review it. A render of review fixes replaces the reviewed file instead and becomes the next version of that video. |
| `open_video` | Switch the open review page to a version, optionally at a time or on a comment (within a few seconds; while you are typing, the page asks you first). After re-rendering a file in place, the agent passes the new `durationMs` and `keepRanges`, and `previousPath` if it moved the old file to another folder. |

Writes from the browser and the MCP server go through a shared lock, so neither overwrites the other. After updating Video Review, restart the AI editor (or its MCP server) as well as the app: an MCP server still running the older code uses the older lock files and would not wait for the app.

**Export** downloads JSON with the exact video version, timestamps, frame numbers and original-source ranges. A range that crosses a cut maps to multiple source spans. `python export_saved_comments.py` prints the open comments with source mappings without the MCP server.

When a new version comes in, its open comments move to the same original frames in the new render. Done comments keep their version and its times.

## Repository contents

`web/` is the interface used by both versions. The comment rules (fields, limits, who may write and edit, the messages) are in `web/review-rules.json`, the one file both versions read: `web/review-core.js` applies them for the browser and the online Worker, `review_store.py` for the offline app (what a new render does to a video's versions is in `web/versions.js` for the browser and the Worker), and `tests/fixtures/review-rule-cases.json` is one table of cases both must answer the same way. `cloud/worker.js` is the online version's Worker and MCP endpoint. `server.py` serves the offline app, configured video files and comment API. `mcp_server.py` exposes the same comments to an AI editor, and `review_store.py` holds the storage both share. `file_store.py` is the one way any file in the data folder or a video folder is locked and saved (an operating-system lock per file, never broken by a timeout, and safe saves that retry on Windows). `media_tools.py` is the one way any script finds and runs ffmpeg and ffprobe: the PATH, then on Windows the user PATH and the usual install folders (winget, Chocolatey, Scoop, `C:\ffmpeg\bin`) or on a Mac or Linux the Homebrew and system folders, then the app's own `bin` folder; a missing tool is named with the command that installs it. `time_format.py` and `web/time-format.js` are the one way any time is written (timecodes, SRT and VTT timestamps, `1:02` and `1:02.500` clocks, the frame shown at a time), for the Python scripts and for the browser and the Worker; `tests/fixtures/time-format-cases.json` is one table both must answer the same way. The offline server answers only requests addressed to `127.0.0.1` or `localhost` on its own port. `web/transcript-editing.js` holds the transcript panel's editing rules (what is selected, what Delete, Undo and Restore do, how a note is saved), with saving and the comment list passed in, so `tests/transcript-editing.test.mjs` runs them without a browser; `web/transcript-panel.js` draws them. `web/sha256.js` works out a whole video file's SHA-256 a stretch at a time, so a long video does not have to fit in memory. `web/player-settings.js` holds the player's speeds, and the settings it keeps in this browser (arrow-key step, time format, theater). `web/panel-layout.js` holds the rules for where the panels sit (moving, tabs, resizing, hiding), without a page, so `tests/panel-layout.test.mjs` runs them without a browser; `web/panels.js` draws them and remembers the layout. `examples/` contains sanitized starter configuration. The Windows launcher is optional.

Local manifests, comments, logs, media and generated exports are excluded by `.gitignore`. Before pushing, review `git status` to check that only application source is staged.

The UI can use online web fonts, with system-font fallbacks. Video data and review comments are stored locally. This is a single-user local tool, not an authenticated internet service.

## Development checks

These need Bash and Node as well as Python, but no `npm install`:

```sh
bash scripts/agents/run-tests.sh
node tests/transcript-panel-browser.mjs
node tests/listening-browser.mjs
node tests/big-waveform-browser.mjs
node tests/cut-preview-browser.mjs
node tests/player-settings-browser.mjs
node tests/panels-browser.mjs
node tests/preview-browser.mjs
node tests/comment-labels-browser.mjs
node tests/versions-browser.mjs
node tests/demo-browser.mjs
node tests/comment-fixes-browser.mjs
```

`npm run check:browser` runs these browser checks in that order, after the backend, sync and join-fade checks. The tests cover local video range requests, comment persistence, timestamp validation, origin checks, the MCP tools, and the transcript, cut and waveform logic, using temporary data directories. The browser checks need Python, ffmpeg and Playwright and make their own small test video. They run the app with `python3`, on Windows with the Python 3.13 installed for this user or else `python`; `VIDEO_REVIEW_PYTHON` names another one. The big-waveform check turns its test video into a 3 GB review copy that takes no disk space (a sparse file; on Windows it marks the file sparse with `fsutil`). The transcript-panel check edits a transcript at desktop and phone width. The player-settings check tries the speed menu, the settings menu (arrow-key step, time format, theater, full screen), and checks that the choices are kept after a reload. The panels check moves, stacks, resizes, hides and resets the panels with the mouse, the keyboard and touch, and checks that the layout is kept after a reload and fits a phone. The preview check confirms that the test site's version label covers no button or panel at phone and desktop widths. The versions check brings in a second render in both apps at desktop and phone width, opens the older version and goes back, and checks where the open and done comments are. The demo check uses the example online and offline and confirms its changes stay separate from the real library. What each suite checks is in the comments and assertion messages in its file.
