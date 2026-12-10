# A machine connection for the fleet

The hosted Video Review keeps at most five agent connections per session, and each **Connect agent** pushes out the oldest. The fleet's bridge held one of those five, so every time Lex connected other agents the fleet was pushed out and got 401 "This agent connection was disconnected" until he pressed Connect agent again and pasted the new token. The fleet now gets its own machine connection: an admin route (`POST /api/machine-token`, guarded by the `MACHINE_ADMIN_KEY` Worker secret and compared in constant time) mints one machine token per session. It sits outside the five, so Connect agent never pushes it out. The same route renews it: each mint replaces the previous machine token.

Disconnect agents still means "no agent may reach this session": it forgets the machine token and blocks the route, which answers `blocked` until Lex chooses Connect agent again. After that, the fleet's next renew gives it a working token, with no paste. The machine connection shows in the agent button like any connected agent once the fleet uses it, so Lex sees it and can disconnect it; nothing else on screen changes.

The admin key can mint a token for any session whose hash it is given, so it is a Worker secret held only by the fleet, at least 32 characters, never logged, and never returned. The Worker stores only a SHA-256 of the machine token, as it does for Connect agent's tokens.

Evidence: the lead's TOOLS-585 brief of 2026-12-10 (the 401 the fleet saw, "does not count toward the 5", "Disconnect still blocks it until he connects again", the renew answers `ok` and `blocked`); `MAX_TOKENS` and the `create-token` case in `cloud/worker.js`; `tests/machine-token.test.mjs`.
