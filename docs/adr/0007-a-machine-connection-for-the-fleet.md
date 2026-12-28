# A machine connection for the fleet

Hosted Video Review keeps up to five agent connections per session, including unused prompts. At five, it refuses new requests. Earlier versions replaced the oldest connection. The fleet's bridge held one of those five, so every time Lex connected other agents the fleet was pushed out and got 401 "This agent connection was disconnected" until he pressed Connect agent again and pasted the new token. The fleet now gets its own machine connection: an admin route (`POST /api/machine-token`, guarded by the `MACHINE_ADMIN_KEY` Worker secret and compared in constant time) mints one machine token per session. It sits outside the five, so Connect agent never pushes it out. The same route renews it: each mint replaces the previous machine token.

Disconnect agents still means "no agent may reach this session": it forgets the machine token and blocks the route, which answers `blocked` until Lex chooses Connect agent again. After that, the fleet's next renew gives it a working token, with no paste. The machine connection shows in the agent button like any connected agent once the fleet uses it, so Lex sees it and can disconnect it; nothing else on screen changes.

The admin key can mint a token for any session whose hash it is given, so it is a Worker secret held only by the fleet, at least 32 characters, never logged, and never returned. The Worker stores only a SHA-256 of the machine token, as it does for Connect agent's tokens.

Agent keys expire (Lex, 2026-12-26). They used to work forever, so a key left in a log or an old chat stayed usable. Now a key stops working after 7 days without use, for Connect agent and the machine connection alike; every use starts the 7 days again, and a key that was never used counts from when it was made. The Worker checks this on every call. An expired key is deleted when the Worker next looks at the session's keys, and when no agent is connected any more, so is everything the tab shared with agents. An expired machine key is not blocked: the fleet's bridge gets a 401 and renews it by itself.

Connect agent keys made before 2026-12-26 16:00 UTC stopped working for good, because some were found readable in logs and saved chats. The machine connection is left out of that cut-off.

Evidence: the lead's TOOLS-585 brief of 2026-12-10 (the 401 the fleet saw, "does not count toward the 5", "Disconnect still blocks it until he connects again", the renew answers `ok` and `blocked`); `MAX_TOKENS` and the `create-token` case in `cloud/worker.js`; `tests/machine-token.test.mjs`.
