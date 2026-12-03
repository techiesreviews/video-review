# The video never leaves the reviewer's computer

Both the offline app and the online app play the video from the reviewer's own computer and never upload it. Online, only the comments and video details pass through a small per-session relay while an agent is connected, and the agent edits its own copy of the file on the same computer. So the online app stores no video and runs on Cloudflare's free plan. The cost: the agent must run on the computer that holds the files, and a reviewer may have to pick the file again after a refresh.

Evidence: README.md ("It plays locally and is never uploaded", "What leaves your computer", "It runs on Cloudflare's free plan"); docs/words.md (**Add video**); commit fbecded, which published the hosted connection.
