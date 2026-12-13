# Video Review

Video Review is where Lex reviews a video edit through its transcript: he listens, marks cuts as a preview, leaves timestamped comments, and lets his own AI agent make the real changes in DaVinci Resolve. Recording, Resolve templates, and channel editing scripts live outside this app repository.

This file names the ideas. The exact words on screen, the words to avoid in the interface, and the code names are in [docs/words.md](docs/words.md); for what a person sees, words.md wins. The decisions behind these ideas are in [docs/adr/](docs/adr/).

## Language

### Videos and versions

**Video**:
One piece of content under review, such as an episode or a Short, listed in the library with its versions.
_Avoid_: Project, clip, file

**The demo**:
The example video behind Try the demo, with ready-made comments and a transcript. It lives in one browser tab, apart from every real video, and shows each feature the app has.
_Avoid_: Sample project, tutorial, test site

**Version**:
One exact edit of a video, listed in the video's Versions list; when a new version comes in, its open comments move to the new version, and a replacement render stays the same version.
_Avoid_: Revision, copy, build, take

**Render**:
A video file Resolve makes from an edit, for review or for publishing.
_Avoid_: Export, bounce

**Take**:
One recording of a scene; a scene can have several takes, and a take is never a version.
_Avoid_: Version, clip

**Replacement render**:
A render of review fixes that takes the reviewed file's place under the same name, so its comments stay with it.
_Avoid_: Re-upload, new upload

**Original recording**:
The whole camera or screen recording that every edit is cut from; it is never replaced or changed.
_Avoid_: Raw, master, source file

**Library**:
The list of videos that can be reviewed in this browser, or on this computer in the offline app.
_Avoid_: Media bin, dashboard

**Backup**:
A saved copy of the comments, transcripts and removed entries of every review, never the video itself.
_Avoid_: Export, archive

**Episode folder**:
The one home on disk for everything about one video, named with its Orbit card key first.
_Avoid_: Project folder, workspace

### The transcript

**Transcript**:
The word-timed text of a video, always with every original word, brought in from outside Video Review.
_Avoid_: Captions, subtitles, script

**Local transcript**:
A transcript made on Lex's own computer without paid minutes, meant for a rough cut.
_Avoid_: Whisper transcript, free transcript

**Script**:
The text Lex writes before recording and reads from the Prompter.
_Avoid_: Transcript, prompter text

**Pause**:
A silence between two words that can be chosen and cut like a word.
_Avoid_: Gap, silence

**Original recording's clock**:
Time measured on the original recording.
_Avoid_: Source time, timeline time

**Review file's clock**:
Time measured as the version plays; comments use it.
_Avoid_: Timeline time, local time

### Cuts

**Cut**:
One stretch of words or pauses taken out of the preview; it changes nothing in the video file or in Resolve until an agent applies it.
_Avoid_: Edit, trim, deletion, removal

**Cut list**:
The whole record of what stays and what goes in one edit, handed on to Resolve.
_Avoid_: EDL, edit list, XML

**Keep range**:
One stretch of the original recording that stays in a version, in playing order.
_Avoid_: Segment, region

**Join**:
The place where two kept pieces meet after a cut.
_Avoid_: Splice, transition

**Join check**:
Reading, and then listening to, every join before an edit goes further.
_Avoid_: QC, audio review

**Take cutter**:
The step that reads a transcript and the script and proposes which takes and words to keep.
_Avoid_: Auto-editor, AI editor

**Paper edit**:
The take cutter's written proposal, which Lex reads and approves before anyone builds a timeline or renders.
_Avoid_: Report, summary, plan

**Retake**:
Another try at the same line after a failed one, marked by a quiet "again" with a pause around it.
_Avoid_: Redo, second try, re-record

**Ad-lib**:
A line Lex said that is not in the script and that no later take replaces.
_Avoid_: Off-script line, improvisation

**Demo** (in a cut list):
A stretch of screen demo with no speech, which is never cut. The example video in the app is the other demo, under Videos and versions.
_Avoid_: Screen recording

**Approval**:
Lex's recorded yes to one exact cut list, which stops counting the moment that cut list changes.
_Avoid_: Sign-off, OK

**Review video**:
The video rendered from an approved cut list for Lex to review.
_Avoid_: Export, proof, preview

### Comments and the agent

**Comment**:
A remark pinned to one frame or a range of a version, with replies, open until it is resolved; comments live in the Comments panel.
_Avoid_: Feedback, annotation, ticket, issue

**Resolved**:
A comment whose change is made; until it is resolved it is open, and it can be reopened.
_Avoid_: Done, closed, archived

**Note**:
The words typed for the agent on chosen words; once saved, a note is a comment.
_Avoid_: Message, prompt

**Request**:
A comment that asks the agent for a change on chosen words or a frame, marked **For agent** in the list.
_Avoid_: Prompt, task, ticket, agent request

**Label**:
One of a fixed set of tags on a comment (Edit, Graphics, Important, Music, SFX); a comment can carry several.
_Avoid_: Tag, category

**Annotation**:
A drawing on the picture.
_Avoid_: Comment, markup

**Marker**:
The mark of a comment on the timeline, which shows who wrote it, Lex or the agent.
_Avoid_: Flag, bookmark

**Agent**:
The reviewer's own AI, connected to Video Review from outside; Video Review itself has no AI.
_Avoid_: Assistant, bot, copilot

**Machine connection**:
The fleet's lasting agent connection to the hosted Video Review, made with an admin key instead of Connect agent; it is not one of the five agent connections, a new Connect agent never pushes it out, and Disconnect agents blocks it until Connect agent is chosen again.
_Avoid_: Service account, API key, bot token

### The player

**Timeline**:
The bar that shows the whole version and moves the playhead; comment markers sit on it. Also called the seek bar. For Resolve's timeline, say "the Resolve timeline".
_Avoid_: Scrubber, progress bar

**Waveform**:
The picture of the sound that can replace the seek bar in the Timeline panel. It shows where to adjust a cut by hand.
_Avoid_: Audio graph, spectrogram

**Filmstrip**:
A row of small pictures from the version along the timeline. Also called the picture strip.
_Avoid_: Thumbnails, storyboard

**Panel**:
One of the four movable parts of the screen: Video, Timeline, Text and Comments. The Timeline panel holds the timeline and the player controls.
_Avoid_: Pane, window, widget

**Layout**:
Where the panels sit, how big they are and which are hidden; the browser remembers it, and Reset layout returns to the first one.
_Avoid_: Workspace, view

**Side panel**:
The place of the Comments panel in the first layout: a column on the right that slides away when hidden.
_Avoid_: Sidebar, drawer

**Theater**:
A bigger picture inside the page, without going full screen: only the Video and Timeline panels show, and the layout stays as it was.
_Avoid_: Cinema mode, wide mode, big player

**Speed menu**:
The three playback speeds, 0.5×, 1× and 2×, under the speed button.
_Avoid_: Rate, tempo

### Resolve

**Resolve**:
DaVinci Resolve Studio, where the final editable cut lives.
_Avoid_: DaVinci, NLE, the editor

## Flagged ambiguities

- **Version** and a render of review fixes: docs/words.md says "a new render is a new version", while the app and the README keep a replacement render as the same version, so its comments stay with it. Lex's TOOLS-580 answer settles that a new version takes the open comments with it, but not whether a render of review fixes is a new version; until he says, follow the app and the README.
- **Timeline**: Lex uses it for Video Review's seek bar, and the word also names the Resolve timeline. Say "the Resolve timeline" for Resolve's.
- The Versions list, annotations and the filmstrip are Lex's words for things TOOLS-580 plans; they are not on screen yet. Moving open comments to a new version is planned the same way; the app does not do it yet.
