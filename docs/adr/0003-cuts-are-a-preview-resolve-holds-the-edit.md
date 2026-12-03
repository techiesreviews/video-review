# Cuts in the browser are a preview; Resolve holds the real edit

A cut made in Video Review only changes what the browser plays. The video file and the Resolve timeline stay untouched until the agent applies the cut list to the editable project, so the final editable cut always lives in DaVinci Resolve. Lex can try a cut and hear it (Play whole cut) before anything is rendered, and the browser never exports a finished video itself.

Evidence: docs/REVIEWING.md step 5 ("This changes preview playback, not the original video file or a Resolve timeline"); docs/words.md (**cut**, **Resolve**: "where the final editable cut stays"); commit 48fd117 ("Let Lex experience the cut in the browser before exporting"); docs/motion-engine.md ("Resolve works as the one engine").
