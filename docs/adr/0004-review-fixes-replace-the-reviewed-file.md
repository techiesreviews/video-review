# A render of review fixes replaces the reviewed file

Updated by [ADR 0011](0011-every-render-is-a-version.md): the file swap below still holds, but the old render now has its own place in the Versions list.

When the agent renders the fixes from a review, it renames the old file, renders under a temporary name, and then puts the new render in place under the reviewed file's original name. The review entry stays the same, so the comments stay on one video and Lex sees them marked done; registering a separate video is only for a genuinely different video. The cost is that the old render survives only under its backup name, not as its own entry in the library.

Evidence: README.md (`register_video`: "Renders of review fixes replace the reviewed file instead (the old file is renamed), so the comments stay on one video"); docs/REVIEWING.md step 7; the instructions the MCP server gives every agent.
