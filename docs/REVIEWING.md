# Review through the transcript

1. Open a video from your computer. In the library you can search titles and transcript words, add a video,
   or archive and restore a review entry. Archiving never deletes the recording.
2. Import an existing word-timed transcript, such as HappyScribe JSON. Import does not buy or start transcription.
   Paragraph-only timestamps cannot be used as invented word timings.
3. Click a word to seek. Drag across words, or Shift-click, to select a phrase. Selecting a pause stays paused.
   Follow playback keeps the current word in view; search finds words in the current transcript.
4. Selecting words opens a slim edit bar right next to them, with one text box, ready to type. **Delete** is the first
   button, then the text box and the small x. Typing shows a grey suggestion from your recent notes; Tab takes it and
   Enter saves the note for your agent. Each request appears in the comment list immediately. Clicking a comment seeks
   the video and transcript. Esc (or the small x) clears the selection.
5. **Delete** (or Backspace/Delete with the text box empty) makes a reversible preview decision. After a delete the next
   words are selected; Ctrl+Z undoes it and selects the words again. A note typed but not sent when Delete is clicked
   is saved with the cut, and Ctrl+Z puts it back in the box, unless a note has been started on another selection; that
   note and its selection are kept, and the cut's note stays in its comment under Resolved. Deleted words stay in the
   transcript, struck through. This changes preview playback, not the original video file or a Resolve timeline.
6. Connect an editing agent using the private connection prompt. Keep the tab open. The agent can read comments,
   request the transcript, and apply approved changes to its local editable project. Export the cut list when needed.
7. For a replacement render, keep the same review entry and file name. Render to a temporary name and check the
   fixes in it. Mark the fixed notes done, so they stay with the version they were made on. Rename the old review
   copy and leave it in its folder, then rename the completed render into place. The agent announces actual
   duration and source ranges with `open_video`. The render is now the newest version and takes the open notes along.
   The words and preview cuts stay with the older version, so the agent sends the transcript of the new cut after it.
8. The **Version** button lists the versions of the video, newest first. Open an older one to look back; the top row
   returns to the newest. The online app may ask for an older version's file once. No version is uploaded.

The hosted app remembers the selected video and agent connection on refresh. A changed render invalidates
the old browser copy. If the browser cannot reopen the file, choose the new copy in the waiting entry.

Download review backups regularly. They include notes and transcripts, not video bytes. Disconnect agents
revokes the session's tokens and blocks the machine connection until Connect agent. A token also stops working
after 7 days without use; choose Connect agent again for a new one. Never commit connection
tokens, footage, transcripts or private review backups.

## The edit bar

- Type a note and press Enter: it is saved as a request for the agent and shown in the comment list. Grey text
  completes it from your recent notes and the quick phrases; **Tab** (or →) accepts it, so Tab never inserts anything.
- Backspace or Delete in an **empty** box removes the selected words from the cut, like a video editor. With text
  in the box they only edit the text. Space in an empty box plays and pauses. Esc clears the text, then the selection.
- When a Delete could not be saved, **Not saved. Try again.** shows next to the bar and the words stay selected.
  When the app cannot tell, it says **No answer, so this may not be saved. Try again.** Trying again never saves the cut
  twice, and the comment of a try that was not saved is closed after the next saved edit or a reload.
- The bar says in one line whether an agent is attached. With none, the note is still saved and waits for it.
  The offline app knows because `mcp_server.py` refreshes `agent-seen.json` in the data folder every 15 seconds while it runs,
  so after the agent stops the bar can still say it is attached for up to 45 seconds.

## Listen and edit through the words

The screen has four panels: Video, Timeline, Text and Comments. Drag a panel by its name to move it: the middle of
another panel makes tabs, an edge puts it beside, and a preview shows where it lands. Drag the line between two panels
to resize them. The x on a panel hides it, and the **Panels** menu brings it back where it was. **Reset layout** returns
to the first layout, with the comments as a side panel. The browser remembers the layout after a refresh.

To work by ear, hide the Video panel: the words get its room and grow with it. **Follow playback** keeps
the current word or long-pause marker vertically centred; switch it off to browse freely. Selecting words
pauses playback. The **Pauses ≥** setting chooses which approximate word-timing gaps to show; a shorter gap, or the stretch before the first word or after the last, still shows while it holds a cut with no words, so that cut can be selected and restored. A cut with no words
inside a word (the waveform handles moved there) marks the pause on the nearer side of that word as cut, and
selecting that pause restores it.

The Timeline panel starts with the seek bar and comment markers. You can cut words right away.
Turn on **Waveform** to replace the bar with a picture of the sound. The browser remembers your choice
and builds the waveform for each video you open while it’s on. If a build fails, press **Retry**.

Selecting a passage opens a close-up and a small overview of the whole video. Click the overview to jump
elsewhere. Comment markers stay on the full timeline in either view.

Hold **Ctrl** and scroll over the waveform to zoom in or out around the playhead. Scrolling up zooms in;
scrolling down zooms out. This changes only the view, never the cut or playback position. **View → Fit video**
returns to the full recording. The overview stays available while zoomed in.

1. Turn on **Waveform**. The browser reads the audio on your computer without uploading the video.
   For an MP4 or MOV with AAC sound, it reads about 20 seconds at a time. As it reads,
   the waveform fills in from left to right, and the part already shown works as below while the rest comes in.
   Other files, and an MP4 or MOV the browser cannot read that way, are decoded whole, up to 512 MB; use an MP4
   review copy if the browser cannot decode the original format or the file is larger.
2. Select a word, phrase or pause. The waveform shows the proposed removal, including the normal breath margins
   for a pause. Change **View** to zoom the time window.
3. Drag the purple start or orange end handle, or enter the two times below the waveform. Arrow keys on a
   handle move one video frame; Shift+Arrow moves five. These adjustments replace the automatic margins.
4. **Hear cut** plays the surrounding audio and skips the proposed removal, without saving that audition.
5. **Delete** in the edit bar saves the preview decision (on a pause it shortens it) and its review request immediately.
   Undo restores it. Export the cut list to apply those decisions to the same editable Resolve timeline.

Waveform heights are scaled for readability; this is not a loudness meter. Pauses are measured between
approximate transcript word times, so listen to the waveform boundaries before accepting a cut. This editor
does not destructively rewrite media or automatically change a Resolve project.

## Experience the cut before exporting

Removals are still previews: playback jumps over them, and the original video file and any Resolve timeline are
not touched. These controls let you hear and feel the result first.

- **Play whole cut** plays from the first kept frame with every removal skipped. If you are in the Original
  transcript view, it switches back to the edited one. **Space** plays and pauses wherever you are, including
  after clicking a word. Enter selects a focused word, and Shift+Space extends a selection.
- **Cuts** is one on/off switch among the player controls. On (the default) plays the cut: removals are skipped.
  Off plays the original, straight through every removal. It reads **Cuts on** or **Cuts off** and is remembered.
  It works from the keyboard (Space or Enter) and takes effect while playing. **Play whole cut** switches it on.
  **Hear cut** always skips the range you are trying. The words you removed stay struck through in the transcript
  either way.
- The timecodes, seek bar, comment times and markers all use the review file's own clock, which is not the
  original recording's. Comments are always saved in that time.
- With Web Audio available, every join is faded for 15 ms out and back in, like the native audio fades in the
  Resolve cut. It applies to
  every jump, including Hear cut. The fade starts early, so it does not hold back the jump, and it only hides
  clicks. It cannot repair a clipped word. It is fixed and has no control. If the browser cannot prepare the fade,
  the Cuts control reads **Cuts on · Fades unavailable**. Missing Web Audio or failed fade setup leaves ordinary
  playback running without preview fades. An interruption after audio has been routed can also interrupt sound;
  pause and play again once the browser allows audio to resume.

A short silence at a join is the browser finding its place in the file, and it is not in the final cut. The picture can
also show a removed frame or two just before the jump. Review copies with frequent keyframes cut that silence
a lot. The measurements are in [`docs/agents/evidence/browser-cut-preview.md`](agents/evidence/browser-cut-preview.md).

## Ask the agent to change something

Select words or a pause, choose **Ask agent**, write what should change, and choose **Send to agent**. For a single
moment or a range with no words selected, write in the comment box, open the time chip and choose **Ask agent**.
The request appears in the comment list marked **For agent**, with its quote and frames. You can edit, reply to or
delete it like any comment. Nothing changes until your connected agent acts on it.

### For agents

`list_comments`, `get_comment` and, on the hosted app, `wait_for_comments` return these requests with an
`agentRequest` field:

```json
{"type": "change", "instruction": "Tighten this and keep the laugh", "quote": "keep the laugh",
 "wordIds": ["W5", "W6", "W7"], "firstWordId": "W5", "lastWordId": "W7", "startFrame": 750, "endFrame": 780,
 "sourceSpans": [{"sourceStartFrame": 1050, "sourceEndFrame": 1080, "sourceStartMs": 35000, "sourceEndMs": 36000}],
 "transcriptRevision": "r1"}
```

`instruction` is always the comment's current text. `startFrame` and `endFrame` are frames in the review file
(`endFrame` is null for a single frame), and `sourceSpans` are frames in the original footage. `quote` is null and
`wordIds` is empty when the moment has no words. The stored `editRequest` has type `change` and keeps the quote, word
IDs and frames from when it was asked. Other request types are unchanged and have no `agentRequest`.

`get_transcript` returns the reviewer's current preview removals as `draftEdits`:
`{id, startMs, endMs, wordIds, quote, kind, commentId}`, in review-file milliseconds, with `kind` either `words` or
`pause`. A cut's optional `takenIn` lists earlier cuts it replaced, kept only for Undo; they remove nothing. Each keeps its old place in the list as `at`, so Undo puts it back there. The removals
are not in the rendered file until an agent applies them. The hosted app reads them from the open tab.

Send the words of the same render again without `draftEdits` and the reviewer's cuts stay, also when a word is corrected.
To change or clear cuts, send the new `draftEdits` with `draftEditsWas`: the list `get_transcript` gave you. What the
reviewer changed since is kept, and a change to the same stretch is refused. A list without `draftEditsWas` may add cuts,
and is refused when a saved cut would go or change.

## See the original words and restore a passage

The transcript always shows every original word. Words deleted in this review stay in place, struck through and dimmed,
and pauses keep their original length (a shortened pause shows both lengths); the waveform is greyed where a cut is.
Click a deleted word to bring back just that word: a cut with words left on both sides becomes two cuts. To bring back
several, drag over them and press **Restore** in the edit bar (the first button reads Restore on words that are all
deleted); other cuts remain. Playback and the exported cut list still skip the deleted words.

Drag across words, or click one and Shift+click another, to select whole words; the selection shows as one band in the
transcript and one on the waveform. The playing word has a soft ground with an underline instead, so it never looks
selected; inside a selection it shows as a white underline. **Delete** makes one cut, and takes in any deleted words
next to or inside it. The local server measures each video's loudness even with **Waveform** off. Online, cuts
follow the transcript's word times until the waveform supplies that measurement. Turning off a finished waveform
keeps the measurement for that video in this tab. Once the sound is available, new cuts use the pauses around
the words, or the quietest moment when words run together. The edges fall on whole frames and keep the longer pause.

The browser reads 20-second stretches at the same 16 kHz the server uses, whatever the length of the video, so
a word's last soft sound ("s", "f", "th") is kept the same way; the tab holds one stretch of sound at a time, and reads
it from the file in pieces of 4 MB at most (the file's index is read once, whole, before the sound). While the waveform
is still filling in, a cut whose pause lies in the part already shown (with about 2 seconds to spare) uses the sound,
and one further on follows the word times. What counts as a pause there is judged on the part already shown, which
settles within the first seconds of speech. Turning off a waveform mid-build, switching files or losing access to the file
discards the partial measurement. Without another measurement, cuts follow the word times again.
The cut shown for a selection keeps up as the loudness comes in or goes, so **Delete** saves the
cut that is shown; times you set yourself stay as they are, and so does a time you are typing. A file decoded whole
decodes at 16 kHz up to 30 minutes and at 8 kHz beyond, as before, so the tab holds no more audio than it did for an
hour: online, its cut edges can clip a word's last soft sound. With the server's loudness in, the waveform decodes at
8 kHz for the bars only. Each join fades over 15 ms on the kept side in the exported cut list (`audioFadeMs`). The
preview's fade ends 20 ms before each cut, because the player's clock trails the sound it has already sent, so the
preview never plays sound from inside a cut.

The attached transcript may also contain an `original` section with the full source recording's word timings,
duration and source identity. Its word IDs must match those in the derived review transcript. This section is
private review data and survives saving, backups and refresh; it is not a new transcription.

With that source attached, the transcript also shows blocks labeled **Removed in Resolve**, including
missing speech and trimmed pauses. These blocks use the original recording's clock. **Restore in Resolve**
creates a timestamped restoration request with that source range. Click a missing word, then Shift-click another,
to request only that phrase. Search includes these original words.

Already rendered-out material is absent from the current MP4: showing its text cannot play it or immediately
reinsert its sound. The agent restores it in the same Resolve timeline from the source recording, checks the
new joins, and replaces the review render. Review-clock positions and original-clock source anchors stay separate.
