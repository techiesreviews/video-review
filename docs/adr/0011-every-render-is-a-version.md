# Every render is a version you can open again

When a new render comes in, the version before it stays in the video's Versions list, so Lex can open it and look back. The new render takes over the video's id, its file name and its open comments. The outgoing version becomes a library entry of its own with the length, source ranges and transcript it had, and it keeps the comments that were marked done on it. Open comments move to the moment of the new render that shows the same original frames. Words and preview cuts are timed on one cut, so when the length or source ranges change they stay with the older version only, and the agent sends the transcript of the new cut. This replaces the cost named in ADR 0004, where the old render survived only as a renamed file.

Keeping the id on the newest version means that links, agent calls, transcripts, cuts and comments saved before this change still point at the right video. The other choice was a new id for every render, which would have moved all of those on each render and broken an agent still working with the old id.

The library, the search and the removed videos show each video once, as its newest version. Removing or restoring a video takes all its versions along. An older version gets no more renders.

The offline app recognises a new file by its fingerprint, so announcing the same file again only corrects its details. The old file is found by that fingerprint in the folder it was in, or at the `previousPath` the agent gives. When it is not there, the version stays in the list without a file, and the app never plays another file in its place. The online app keeps the browser's permission for each file it opened; when the browser has none, it asks for the file. Until that file is open nobody knows whether an announced render is new, so the version is made when Lex opens it, and a transcript sent ahead of it waits with the video. No version is copied or uploaded (ADR 0001).

Evidence comes from TOOLS-607, the shared review rule cases, `tests/test_versions.py` and `tests/versions-browser.mjs`.
