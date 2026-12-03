# Video Review

Video Review is where Lex reviews a video edit through its transcript: he listens, marks cuts as a preview, leaves timestamped comments, and lets his own AI agent make the real changes in DaVinci Resolve. It also covers the recording side that feeds an edit: scenes, takes, the best take and the rough cut.

This file names the ideas. The exact words on screen, the words to avoid in the interface, and the code names are in [docs/words.md](docs/words.md); for what a person sees, words.md wins. The decisions behind these ideas are in [docs/adr/](docs/adr/).

## Language

### Videos and versions

**Video**:
One piece of content under review, such as an episode or a Short, listed in the library with its versions.
_Avoid_: Project, clip, file

**Version**:
One exact edit of a video; every comment belongs to the version it was made on, and a replacement render stays the same version.
_Avoid_: Revision, copy, build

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

**Demo**:
A stretch of screen demo with no speech, which is never cut.
_Avoid_: Screen recording

**Approval**:
Lex's recorded yes to one exact cut list, which stops counting the moment that cut list changes.
_Avoid_: Sign-off, OK

**Review video**:
The video rendered from an approved cut list for Lex to review.
_Avoid_: Export, proof, preview

### Comments and the agent

**Comment**:
A remark pinned to one frame or a range of a version, with replies, open until it is resolved.
_Avoid_: Feedback, annotation, ticket, issue

**Note**:
The words typed for the agent on chosen words; once saved, a note is a comment.
_Avoid_: Message, prompt

**Agent request**:
A comment that asks the agent for a change on chosen words or a frame.
_Avoid_: Prompt, task, ticket

**Agent**:
The reviewer's own AI, connected to Video Review from outside; Video Review itself has no AI.
_Avoid_: Assistant, bot, copilot

### Scenes and takes

**Scene**:
One numbered section of the script, recorded as one or more takes; sections without a number are not scenes.
_Avoid_: Shot, chapter, clip, segment

**Take**:
One recorded attempt at a scene.
_Avoid_: Clip, shot, attempt, recording

**Star**:
Lex's pick of a take; it always wins.
_Avoid_: Favorite, like, rating

**Sound check**:
One of three free checks on a take's sound: it ends early, its length is off, or it has a long pause.
_Avoid_: QC, validation

**Favorite**:
The take the computer prefers from the sound checks; it is a hint for Lex and never decides anything.
_Avoid_: Star, best, top

**Best take**:
The take a scene uses in the rough cut: Lex's star if there is one; otherwise the newest take, unless it ends early or has a long pause while an older take is clean, and then the newest clean older take.
_Avoid_: Selected take, final take

**Flagged scene**:
A scene where an older clean take was used because the newest ends early or has a long pause, waiting for Lex to look.
_Avoid_: Warning, error

**Rough cut**:
The first cut list built from the best take of every scene, in script order.
_Avoid_: Assembly, draft cut

**Overview page**:
The one page per video that shows its scenes, takes, stars and rough cut, and also works as a saved file.
_Avoid_: Dashboard, board, scene view

### Resolve

**Resolve**:
DaVinci Resolve Studio, where the final editable cut and the motion graphics live.
_Avoid_: DaVinci, NLE, the editor

**Template**:
A reusable motion graphic, such as a verdict card, that is filled in with new text and placed in Resolve.
_Avoid_: Preset, overlay

## Flagged ambiguities

- **Version** and a render of review fixes: docs/words.md says "a new render is a new version", while the app and the README keep a replacement render as the same version, so its comments stay with it. Lex has not yet settled which wording is right; until he does, follow the app and the README.
