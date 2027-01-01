# State machines

The parts of Video Review that move through a fixed set of states: what the states are, what must always hold, and which moves exist. Read the table of a part before you change it. A change that adds, removes or guards a move also changes its table here, and names the test that covers it.

An **explicit** machine is defined in one place in the code. An **implicit** one is spread over flags, timers or files. A dash in a Guard column means the move has no condition. Code is named by file and function, because line numbers go stale.

| Machine | Type | What it does |
| --- | --- | --- |
| [Comment life](#comment-life) | explicit | A comment is written, answered, resolved or reopened, deleted, and brought back with Undo. |
| [Writing a new comment](#writing-a-new-comment) | explicit | The box for a new comment, one per video version. |
| [Editors in the comment list](#editors-in-the-comment-list) | explicit | The small boxes for an edit, a reply and the labels. |
| [Words that are not saved, after a reload](#words-that-are-not-saved-after-a-reload) | explicit | What was typed and not saved comes back in its own box. |
| [An agent's request to open a video](#an-agents-request-to-open-a-video) | explicit | Opens at once, or waits while words are not saved. |
| [Preview cuts and saved words](#preview-cuts-and-saved-words) | implicit | The words of a video and the cuts made in them are saved together. |
| [Versions and new renders](#versions-and-new-renders) | explicit | A render becomes a version; the one before it keeps its words, cuts and resolved comments. |
| [Cutting words in the transcript](#cutting-words-in-the-transcript) | explicit | Selecting, cutting and restoring words, and the note that goes with them. |
| [Loading words into the panel](#loading-words-into-the-panel) | implicit | Shows the right words when loads overlap. |
| [The file of the open video](#the-file-of-the-open-video) | implicit | Plays, asks for permission, or asks for the file. |
| [Link between this browser and the agent](#link-between-this-browser-and-the-agent) | implicit | One tab holds the line to the agent; the others follow it. |
| [Agent session on the server](#agent-session-on-the-server) | implicit | Keeps the agent's keys and a short queue of changes. |
| [Library](#library) | implicit | A video is listed, removed or restored with all its versions. |
| [Telling the local agent what is on screen](#telling-the-local-agent-what-is-on-screen) | implicit | Reports the open video and the playhead. |
| [Add a video window](#add-a-video-window) | implicit | Reads a chosen file and asks for a title and frame rate. |
| [Link to the Studio Helper](#link-to-the-studio-helper) | implicit | Follows the helper that knows which video is active. |

## Comment life

Kept in `applyChange` (`web/review-core.js`: browser, demo and hosted app) and its twin `apply` (`review_store.py`: local app).

States: **open**; **done** (shown as Resolved); **deleted** (in `deleted`, the last 20 only); **gone** (pushed out of that list).

Must always hold:

- A comment id is in the comments or in `deleted`, never in both.
- Both stores give the same answer to the same change.
- The same comment or reply sent twice is saved once.
- An edit never replaces text its writer has not seen.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | refresh | latest saved list | A read started before a save cannot replace its result. The page draws the current list after loading the video. |
| none | `add` | open | the same stamp, text, range and author returns the first comment |
| open or done | `update` with text | same | only the reviewer's own comments; with `textWas`, another text saved since is refused (`textChanged`) and sent back as `now` |
| open or done | `update` with labels | same | with `labelsWere`, only the labels the person changed count |
| open or done | `update` with a status | open or done | everything is checked before anything changes |
| open or done | `reply` | same, or the status sent along | with `replyId`, the same reply again changes nothing; other words under that id are refused |
| open or done | `delete` | deleted | — |
| deleted | `restore` | as it was | refused when it is already back or its video is unknown |

Tests: “local comment saves” in `tests/backend.test.mjs`, “refresh draws the latest comments” in `tests/review-page.test.mjs`, `tests/fixtures/review-rule-cases.json`, run by `tests/review-rules.test.mjs` and `tests/test_review_rules.py`; `tests/test_review_store_safety.py`; `test_an_edit_of_text_that_changed_elsewhere_answers_with_the_text_saved_now` in `tests/test_server.py`.

## Writing a new comment

Kept in `composer` and `composers` (`web/app.js`), with the rules for a box that is being saved in `web/drafts.js`.

States: **off** (no video is open: the whole box is `inert`); **empty**; **writing**; **saving** (`composer.sent` holds what was sent); **kept** (another version is open, or none; the words, labels and time wait in `composers`).

Must always hold:

- The box takes words only while a video is open, so no words are without a video. It stays on for the open video while another one is added.
- Only the words that were sent leave the box, and only once they are saved.
- Words, labels and time stay with their video version. A time chosen on another render is dropped; the words are not.
- One press saves once, also when it is pressed again after a lost answer (`tried` keeps the stamp). Newer words joined to words that did land are sent alone (`withoutLanded`), here and in a reply.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| off | a video opens | empty, or what was kept for it | an Add that is cancelled or fails opens nothing |
| any | the last video is removed | off | what was typed waits for its video |
| empty | type, or choose a label or a time | writing | — |
| writing | Send or Enter | saving | not while this box is saving |
| saving | saved | empty, or writing with what is newer | words, labels and a time chosen since the send stay |
| saving | failed | writing | the words sent come back, also when the box was used for others; the time stays unless a new one was chosen |
| writing or saving | another version opens | kept | — |
| kept | its version opens again | writing or saving | — |
| kept | saved or failed | empty or kept | touches that version's words only, never the box on screen |
| any | the page loads again | as it was | see [Words that are not saved, after a reload](#words-that-are-not-saved-after-a-reload) |

Tests: `tests/drafts.test.mjs`; the comment box tests in `tests/review-page.test.mjs`; in `tests/typed-words-browser.mjs` "without an open video", "a comment being typed stays when an agent opens another video", "letters, a label and a time chosen while a comment is saving stay", "the same words typed again while a comment is saving are a new comment", "a comment that fails to save keeps its words", "a comment saved after the person left the video", "a time chosen on another render is dropped", "words typed over a comment whose answer is lost" and "labels or a time chosen for the next comment stay with their video".

## Editors in the comment list

Kept in `editors` (`web/app.js`), one per comment. Each holds its mode (edit, reply or labels), its own box, and the text or labels it started from.

States: **closed**; **open**; **saving** (`sent`); **refused** (its message shows under the box); **clash** (the comment changed elsewhere: both texts show).

Must always hold:

- An editor with words or a changed choice of labels that are not saved closes only when the person saves or cancels. A redraw, a filter, another editor or another video keeps it.
- A save closes only its own editor.
- After a clash nothing is saved until the person chooses.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| closed | Reply, Edit or Labels | open | closes the editors that hold nothing unsaved |
| open or refused | Save, Reply or Enter | saving | not while it is saving; the text may not be empty |
| saving | saved | closed, or open with what is newer | — |
| saving | failed | refused | the words stay; the same reply keeps its `replyId` for the next try |
| saving | another text is saved now | clash | — |
| clash | Save your words | saving | based on the text shown as saved now |
| clash | Keep the saved text | closed | — |
| open, refused or clash | Cancel or Escape | closed | — |
| closed or open | the transcript's note box is refused | clash | not over a reply that is being typed |
| open | the list changes elsewhere | open | the list is drawn again around the box, which stays on the page; a box or labels nobody touched yet follow what is saved |

Tests: in `tests/typed-words-browser.mjs` "a reply and an edit being typed stay", "Enter pressed twice on Reply saves one reply", "a reply whose save fails keeps its words", "a late save does not close another box", "what changes elsewhere shows around a reply being typed", "an edit box and labels nobody touched yet follow what changes elsewhere", "an edit of a comment that changed elsewhere shows both texts", "an edit whose answer was lost", "a comment changed from the transcript’s note box" and "a refused note does not take the place of a reply being typed"; `tests/comment-fixes-browser.mjs`, `tests/comment-labels-browser.mjs` and `tests/sync-browser.mjs` for labels and refreshes.

## Words that are not saved, after a reload

Kept in the tab's `sessionStorage` (`keptDrafts` in `web/drafts.js`), written by `draftsNow` and put back once by `bringDraftsBack` (`web/app.js`). They carry the id of their tab, and an open page holds a Web Lock on that id.

States: **nothing kept**; **kept** (what every box in `BOXES` holds, per video version).

Must always hold:

- A duplicated tab starts with a copy of the original's storage. It leaves those words to the original and starts empty. It asks for the tab's lock once and never waits for it; only a page that loads again waits, up to two seconds, for the page it was. The comment box takes no words until the first video shows. A browser without Web Locks cannot tell the two apart: there the duplicate offers the words too.
- They are back before the first video shows: at the first read of the library that works, also of an empty one. That is the page's start, or a refresh that is faster or comes after a start that failed. Only that first read sets the save status and shows the empty library (`showLibrary`); a start that answers or fails later changes neither the save status nor a comment's error. That first video is the one that was open before, and a video that an agent opened by then stays open. Only the local app reads its library after the page can refresh; hosted and in the demo no refresh comes in between.
- Nothing of it goes to a server or an agent. The words last as long as the tab: closing it ends them, unless the browser opens that tab again.
- Words that were saved, sent or cleared do not come back. Words that were on their way count as not saved, unless the saved comments hold them.
- Full or blocked storage never stops typing or saving.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | something is typed, chosen or saved, or the page goes away | kept, or nothing kept when every box is empty | not before the kept words are read |
| kept | the page loads again, or the closed tab is opened again | kept | the lock on the tab's id is free within two seconds; before the first video shows; a note on an open comment comes back in that comment's own editor, and a request with its selection when those words are still the same |
| kept | the tab is duplicated | nothing kept in the duplicate | the original still holds the lock |
| any | Start the demo again | nothing kept, in the demo | the words of the real app stay |

Tests: `tests/drafts.test.mjs`, `tests/demo-browser.mjs`; in `tests/typed-words-browser.mjs` "after a reload", "on its way keeps the words", "come back together", "a duplicate of the tab", "a closed tab that the browser opens again", "an edit that comes back", "faster than the page's start", "still says so when the page's start", "a page whose start fails" and "full or blocked storage"; the start-up tests in `tests/review-page.test.mjs`.

## An agent's request to open a video

Kept in `wanted` (`web/app.js`, `openFromAgent`). It comes from the relay (hosted) or `view-request.json` (local app).

States: **nothing asked**; **waiting** (the line above the panels asks the person).

Must always hold:

- What is typed or chosen and not saved keeps the screen. `BOXES` in `web/drafts.js` lists every box that counts, and `holding` in `web/app.js` says what each one holds: a new comment (words, labels or a time), an edit, a reply, labels, a note on an open comment, and a new request on chosen words.
- After a wait, only the newest move goes on: a video the person opened meanwhile stays as it is.
- An agent is never told that a video is open when it is not. The hosted answer then has `opened: null`, with `waiting` while the person is asked, and without it when another video was opened meanwhile.
- A new render of the open video loads at once; only the jump waits.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| nothing asked | request | nothing asked, video open | nothing unsaved, or the open video without a time or comment |
| any | request | waiting | something is not saved; the newest request replaces the one before |
| waiting | a request that is carried out | nothing asked, video open | nothing unsaved any more |
| waiting | Open | nothing asked, video open | the words stay with their version |
| waiting | Not now, or the person opens that video | nothing asked | — |

Tests: in `tests/typed-words-browser.mjs` "a comment being typed stays when an agent opens another video", "a reply and an edit being typed stay", "a waiting request says open once its video is no longer the one on screen", "every box", "a request that is carried out clears an older one that waits", "a request whose video is still loading" and "an agent opens a video at once when nothing is typed"; `tests/demo-browser.mjs`.

## Preview cuts and saved words

Kept in `storeTranscript` (`web/transcript-core.js`) and `save_transcript` (`review_store.py`), with one rule for cuts saved from two places: `mergeCuts` (`web/cut-core.js`) and `merge_cuts` (`review_store.py`). The page knows which words and cuts it shows by `wordsShown` (`web/app.js`).

States: **no words**; **words, no cuts**; **words with cuts**; **this tab is behind** (`wordsVersion`, which follows the words and the cuts, differs from `wordsShown`).

Must always hold:

- Cuts are only saved onto the words and the version they were made on (`onVersion`). A new render with the same words refuses them, and the page says so and shows its words. A page from before that field can only save cuts on a first version; on a later one it is told to reload.
- A save is applied to the newest cuts. It names the list it started from (`draftEditsWas`), so what another tab or an agent changed since stays. A page from before that field replaces the list.
- Two changes to the same stretch are never mixed: the later one is refused (`cutsChanged`) and the page shows the cuts saved now.
- Words sent again for the same render and mapping never take cuts away. Only a list with `draftEditsWas` changes or clears them, and it does not bring back a cut that was undone since.
- Words for the same render that differ keep the cuts at their times, on the words spoken there.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| words | save the cuts | words with cuts | refused when the saved words are no longer the same, or when the same stretch changed elsewhere |
| words with cuts | words come in for the same render and mapping, without cuts | words with cuts | — |
| words with cuts | words come in with a cut list | words, or words with cuts | refused (`cutsKept`) when a saved cut would go or change and the list does not say what it replaces |
| any | words come in for a new render | words | the version rules decide which version keeps the earlier words and cuts. A render that kept its length shows the earlier words and cuts until its own words come in (`carried`); then the earlier cuts stay with the earlier version, and cuts made since stay here |
| words with cuts | words come in while nobody can tell whether the file changed | words with cuts | `keptCuts`: a new render that turns up later starts without them, and gets the cuts made or changed since |
| behind | refresh | words | waits while a drag or a save is going on; what this tab saved itself is not drawn again |

Tests: `tests/fixtures/cut-merge-cases.json`, run by `tests/transcript-cuts.test.mjs` and `tests/test_transcript_cuts.py`; `tests/transcript.test.mjs`, `tests/test_transcript_review.py`, `tests/save-answer-browser.mjs`, `tests/cuts-stay-browser.mjs`.

## Versions and new renders

Kept in `web/versions.js` (`announceRender`, `applyRender`), `openFile` (`web/backend.js`) and `update_render` (`review_store.py`).

States: **reviewed**; **announced** (a render is coming and this browser cannot read it yet); **words came first** (`incoming` or `outgoing`); **older version** (`versionOf`); **file unsure** (`fileUnsure`).

Must always hold:

- One file belongs to one version.
- Open comments move to the newest version; resolved ones stay.
- Words and cuts stay with the render they were made on.
- A version and the comments that move with it are saved in one step.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| reviewed | a render that looks the same is announced | announced | — |
| announced | the new file is opened, or the render differs | reviewed, as the next version | — |
| reviewed | a render with a new length or new cuts | reviewed and older version | an older version refuses a render |
| reviewed or announced | the person picks a file | reviewed | the file's identity and length are checked, and the video may not have changed meanwhile |

Tests: `tests/version-announcement.test.mjs`, `tests/version-repeat.test.mjs`, `tests/test_versions.py`, `tests/file-identity.test.mjs`, `tests/versions-browser.mjs`.

## Cutting words in the transcript

Kept in `web/transcript-editing.js` (`generation`, `busy`, `sending`, `note`, `pendingNote`, `dueNotes`).

States: **nothing selected**; **selected**; **saving a cut**; **sending a note**; **note waiting to save** (a pause in typing saves it); **note waiting to close**.

Must always hold:

- A save that started on old words never lands on new words.
- One cut saves at a time.
- A note's text is saved on the text before it (`was`), so a text saved elsewhere is not replaced.
- A note that is not sent stays with its video. One that is being sent comes back only when its save fails.
- A note on an open comment counts as unsaved until its save is confirmed. When the note closes first and the save fails, its words go to that comment's own editor (`keepNote`), one after the other, once no other words are being typed there.
- Each note has its own state, so a slow save of one never touches the words in the next.
- A new request sent again after a lost answer is saved once (`tried`), also when its words moved to another selection.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| selected | Delete or Restore | saving a cut | refused while another one saves |
| saving a cut | saved or failed | nothing selected or selected | the generation must be the same |
| any | new words, or another video | nothing selected | the generation goes up |
| selected | choose other words, a pause or a join | selected | a half-typed request goes along (`takeAlong`); while a comment is open in the box, it waits |
| selected | type in a comment's note | note waiting to save | not while a note is being sent |
| note waiting to save | a pause, or leaving the note | selected | saves on one note follow each other; leaving also tries failed words once more |
| selected | Enter | sending a note | not while another note is being sent |

Tests: `tests/transcript-editing.test.mjs`, with "two savings of one note follow each other, and a text saved elsewhere since is not replaced"; in `tests/typed-words-browser.mjs` "every box", "a note that could not be saved waits", "letters typed after Enter on a new request", "words in a second note", "a note whose comment has an edit with other words", "a new request sent again after a lost answer" and "a half-typed request goes along". The "pair:" cases there take every two boxes of `BOXES` together: a slow save in the first that works, fails or loses its answer, words in the second, an agent's request, and back again.

## Loading words into the panel

Kept in `web/transcript-panel.js` (`loadToken`, `reloading`, `carriedNote`, `leftNotes`).

States: **empty**; **loading**; **shown**; **renewing** (new words come in while the selection and the note are kept); **failed**.

Must always hold: only the newest load draws; a quiet refresh keeps the selection and the typed note.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | a video opens | loading | — |
| loading | the words come in | shown | the token must be the newest |
| shown | the agent sends words, or a save is refused because the words changed | renewing | — |
| shown | quiet refresh | shown | waits while a drag or a save is going on |

Tests: `tests/transcript-panel-browser.mjs`, `tests/comment-fixes-browser.mjs`.

## The file of the open video

Kept in `selectVideo`, `offerMedia`, `gate` and `reloadIfChanged` (`web/app.js`) and `media` (`web/backend.js`).

States: **loading**; **playing**; **needs permission**; **needs file**; **wrong length**.

Must always hold: the player never shows another version's file.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | a video is chosen | loading | an answer for another video is dropped |
| loading | the file is found | playing | — |
| loading | no file, or no permission | needs file or needs permission | — |
| needs file, needs permission | the file is given | playing | the answer for a video that is no longer open is kept for it and shows nothing |
| playing | the length does not fit the review | wrong length | a margin of 60 ms or one frame |
| wrong length | Try again locally, or choose the updated video on the web | loading | The local app reads the review and file again. |
| playing | a new render comes in | loading | an answer for another video is dropped |

Tests: “Try again reads local video details” in `tests/review-page.test.mjs`, `tests/backend-browser.mjs`, `tests/demo-browser.mjs`, `tests/versions-browser.mjs`.

## Link between this browser and the agent

Kept in `relay` (`web/backend.js`) and `agentStatus` (`web/app.js`).

States: **follower** (another tab holds the lock); **connecting**; **on, no agent**; **agent waiting** (a key was made and not used yet); **agent connected**.

Must always hold: one tab applies the agent's changes, and each change once (`appliedOps`). Changes on one video, all its
versions together, run one after another in the order they came (`runAgentOp`), and every change gets its own answer. A file
read that gives no answer for a minute (`readInTime`) fails its change, writes nothing afterwards, and lets the next one go on.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| follower | the tab with the lock closes | connecting | Web Lock |
| connecting | the socket opens | on, no agent | — |
| on | the socket closes | connecting, after a growing pause | a newer socket wins |
| on | Connect agent | agent waiting | Tabs share a pending request. Only its matching answer counts before timeout. The older server answers without an id. The one open request takes that only when no status on this connection ever had `playheadUpdates`. |
| on | no answer to Connect agent for 8 seconds, or an answer without an id from a server not known as older | connecting, at once (`renew`) | the open request fails; the new connection's status tells which server answers, and a late answer stays on the old connection |
| on | the server changes and the connection stays open | on | Cloudflare can do this. Connect agent then fails once at most. The older server skips short position messages, so the whole state follows after 10 quiet seconds, and within 30 seconds of the first change while seeks keep coming (`fullBy`). |
| on | a change from the agent | on | a change applied before is not applied again; it waits for the changes before it on the same video |
| on | words that waited behind a render that did not open | on | refused, so they do not land on the version before it |
| on | a change is done while the connection is down | on, after the connection is back | its answer waits until the server knows this tab again |

Tests: `tests/connect.test.mjs`, `tests/backend.test.mjs`, `tests/backend-browser.mjs`, `tests/comment-fixes-browser.mjs`, `tests/versions-browser.mjs`.

## Agent session on the server

Kept in `cloud/worker.js` (`tokens`, `machine`, `queue`, `results`, `changes`).

States of a key: **none**; **made, not used**; **in use**; **machine connection blocked**. States of a change: **queued**; **answered**; **pending** (no answer within the wait); **no answer** (two minutes without one).
A change whose agent heard pending is kept for an hour from when it was sent (`changes`, with the last state it heard in `told`), and only the
last 50 changes of a session are kept.

Must always hold: Disconnect ends every key at once and blocks the machine connection. An expired key never works again,
and when no agent is connected any more, what was shared with agents is deleted. An agent hears the end of a
change that was pending, as long as it is kept: from `get_change`, or once with its next answer.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | a key is made | made, not used | Earlier keys keep working. At five keys the oldest unused one is dropped, or the oldest agent when all five are used. |
| made, not used | the agent calls | in use | — |
| made, not used; in use | 7 days without use | none | every use starts the 7 days again; an expired machine key can be renewed at once |
| any | the key was made before 2026-12-26 16:00 UTC | none | Connect agent keys only, not the machine connection |
| any | Disconnect | none, machine connection blocked | — |
| none | a change from the agent | queued | a tab must be open and the queue not full |
| queued | the tab answers | answered | — |
| queued | no answer in time | pending | the agent gets a `changeId` for `get_change` |
| pending | two minutes | no answer | the agent hears it |
| pending, no answer | the tab answers | answered | the agent hears it, and why when it failed |
| pending `open_video` | it failed and the agent has not heard it | answered | new words for that video are refused once, with the reason |

Tests: “two pending connections” and “with all five places taken” in `tests/machine-token.test.mjs`, `tests/agent-changes.test.mjs`.

## Library

Kept in `removeVideo` and `restoreVideo` (`web/backend.js`), `archive_video` and `restore_video` (`review_store.py`).

States: **listed**; **removed**.

Must always hold: all versions move together, and no comments or words are lost.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| listed or removed | refresh | latest library | Ignore reads from before removal or restore. |
| listed | remove | removed | the local app writes the archive first, under a file lock |
| removed | restore | listed | a version that is already listed is skipped |

Tests: “remove and restore” in `tests/backend.test.mjs`, `tests/test_transcript_review.py`, `tests/test_versions.py`, `tests/backend-browser.mjs`, `tests/sync-browser.mjs`.

## Telling the local agent what is on screen

Kept in `setView` and `sendView` (`web/backend.js`) and `renderSyncState` (`web/app.js`).

States: **up to date**; **waiting** (400 ms); **ready to send**; **sending**; **failed** (the page says so).

Must always hold: the newest view wins, and one send runs at a time.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| any | the view changes | waiting | the same view again is ignored while one is on its way |
| waiting | 400 ms | ready to send | — |
| ready to send | send | sending | one at a time |
| sending | answer | up to date or failed | only the newest view sets the status |

Tests: `tests/sync-browser.mjs`.

## Add a video window

Kept in `pendingAdd`, `addFile` and the dialog's close handler (`web/app.js`).

States: **closed**; **reading the file**; **ready**; **adding**.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| closed | a file is chosen | reading the file | it must look like a video |
| reading the file | the length is known | ready | a newer file wins |
| reading the file, ready | Escape | closed | Each opening starts with an empty answer. |
| ready | Add | adding | the length must be known |
| adding | saved | closed, video open | — |

Tests: “Escape closes Add” in `tests/review-page.test.mjs`, `tests/comment-fixes-browser.mjs`.

## Link to the Studio Helper

Kept in `web/suite/suite-nav.js`, the shared suite file; change it there, not here.

States: **not found** (looks again when the tab is shown); **connected**; **lost** (tries again after a growing pause); **stopped**.

Must always hold: one loop per page, and a video picked while the link was lost is noticed after it is back. When Studio refuses a video, the menu goes back to the previous one and says so. Without an active video the menu shows “No video selected”.

| From | Event | To | Guard |
| --- | --- | --- | --- |
| not found or lost | the helper answers | connected | — |
| connected | the helper stops | lost | — |
| any | the page goes | stopped | — |

Tests: `tests/helper-media.test.mjs` for its media, `tests/backend-browser.mjs` for its events.
