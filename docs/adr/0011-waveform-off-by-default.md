# The timeline starts with the seek bar

Video Review opens with the seek bar and comment markers. Turning on Waveform starts reading the sound on this computer for the current video and each video opened while it stays on. The browser remembers that choice separately from the old setting. Showing the old panel never meant agreeing to read the sound of every video.

Text cuts still work without the waveform. The local server measures sound independently. Online, cuts use transcript word times until the browser has measured that part of the sound. Turning the waveform off stops an unfinished build and keeps a completed measurement.

Evidence comes from TOOLS-606 and the desktop and phone checks in `tests/player-settings-browser.mjs`.
