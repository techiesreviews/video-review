# Video Review has no AI of its own

The review app never transcribes and never calls an AI. Transcripts are brought in (from HappyScribe, or as a local transcript made on Lex's computer for a rough cut), and every change is made by the reviewer's own agent, which connects from outside. Paid HappyScribe minutes are spent only when Lex asks for them, so importing a transcript never buys or starts a transcription.

Evidence: docs/words.md (**transcript**: "the app never transcribes"; **agent**: "The app never calls an AI itself"); docs/REVIEWING.md step 2 ("Import does not buy or start transcription"); docs/wayfinder/scene-recording/tickets/05-who-marks-the-best-take.md (comparing with the script uses paid minutes, "switched on per video only when Lex asks"); tools/transcribe_local.py ("No upload, no credits").
