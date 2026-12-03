# The video never leaves the reviewer's computer

Both the offline app and the online app play the video from the reviewer's own computer and never upload it. Online, while an agent is connected, a small per-session relay passes on the comments (with their quoted words and change requests) and the video details, plus the transcript and the preview cuts when the agent asks for them, and the agent's replies and the transcripts it sends back; the video file itself never goes through it. The agent edits its own copy of the file on the same computer. So the online app stores no video and runs on Cloudflare's free plan. The cost: the agent must run on the computer that holds the files, and a reviewer may have to pick the file again after a refresh.

Evidence: README.md ("It plays locally and is never uploaded", "What leaves your computer", "It runs on Cloudflare's free plan"); docs/words.md (**Add video**); commit fbecded, which published the hosted connection.
