# A comment can carry several labels

A reviewer or agent can set any combination of Edit, Graphics, Important, Music and SFX. The shared rules list the choices in display order. Both apps store the chosen names in `labels` and return an empty list when that field is absent. The old hidden `category` field defaults to `edit` even when nobody made a choice, so it cannot tell us whether the reviewer wanted an Edit label.

The list filter works alongside Open and Resolved. Timeline markers stay visible so either author’s comments remain reachable. Jumping to a comment clears a label filter only if it would hide that comment.

Evidence comes from TOOLS-602, the shared review rule cases and `tests/comment-labels-browser.mjs`.
