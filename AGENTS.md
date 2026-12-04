# Social Studio — Engineering & Prompt-Hub Guardrails

## 1. Prompt-First Hub Architecture (Prompt -> Analyze -> Video)
- Every user has 1 base Video ID (`<baseId>`) with 3 linked chats:
  1. `PROMPT_ENGINEER` (`prompt-eng-<baseId>`) — **Front-door Hub** (Creator's single chat; Admin's top rail button).
  2. `ANALYZE` (`analyze-<baseId>`) — Script & URL analysis (`0` ElevenLabs credits).
  3. `VIDEO` (`<baseId>`) — Full 3D/Motion rendering, ElevenLabs TTS proxy, Google Drive upload.
- **Strict Admin Rail Order (Top -> Bottom)**: `Prompt` -> `Analyze` -> `Video` -> `Channel`.
- **Never Leak Internal Prompt-Eng CLI Logs**: `pc-connector/src/index.js` must always skip 2-way CLI tailing and transcript replay on `prompt-eng-*` conversations so raw `TARGET_TAB` / `ROUTE:` lines never appear in creator chats.
- **Mirror Media Cards**: `ConnectorHubService.markMediaUploadComplete()` must post Google Drive `"Video ready"` cards to both `<baseId>` (`VIDEO`) and `prompt-eng-<baseId>` (`PROMPT_ENGINEER`).

## 2. Unbreakable Senior Prompt Engineer Invariants
- Never let a Prompt Engineer failure block a user turn: always maintain 3-tier fail-safe (**LLM Router -> Auto-heal fresh session retry -> Deterministic `heuristicRouteForPrompt()` fallback**).
- Prevent context bloat & drift by auto-rotating `prompt-eng-*` CLI sessions every 25 turns (`turnCount >= 25`) and always re-anchoring `<router_contract>` + `AGENTS.md`/`GEMINI.md` grounding.
- Always merge existing fields when updating `.cli-sessions.json` (never drop `trainedAt`, `cwd`, or `promptVersion`).
- Enforce mutually exclusive `ANALYZE` vs `VIDEO` boundaries (explicit `INCLUDES` / `EXCLUDES` + Hinglish edge cases), zero tool execution inside Prompt Engineer, verbatim preservation of user URLs/numbers/attachments, and concise high-signal directives (120–260 words unless user pasted a long script).
- Enforce `CreditService` paywall & `maxVideoMinutes` duration validation on `PROMPT_ENGINEER` just like `VIDEO`.

## 3. Frontend State, Mobile Layout & Asset Isolation
- **Channel Switching (`ChatsPanel.tsx`)**: Always synchronize `viewingUserIdRef.current` immediately on switch and pass `conv.userId` into `openConversation()` — never read stale React `viewingUserId` state inside async fetch callbacks.
- **Mobile 375px Safety**: Use `min-w-0 flex-1` + `whitespace-nowrap shrink-0` on composer pills, modal badges, and buttons so nothing overlaps or wraps awkwardly on `375x812` / `430x932` viewports.
- **Reference Assets in User Workspaces**: Store reusable reference `.mp4` clips inside `./_ref_assets/` (matches `^_?ref` in `mediaWatcher.js` `IGNORED_DIR_REGEX`) and scripts inside `./scripts/` so `mediaWatcher.js` never auto-uploads or deletes reference clips.

## 4. Storage, Security & Deployment Gates
- **Google Drive is Primary**: Never reference Cloudflare R2 in creator-facing UI, rules, or replies.
- **Zero Secret Leaks in Release JAR**: Before committing/pushing `release/social-studio.jar`, always run `jar tf release/social-studio.jar | Select-String "application-local"` and fail on any match.
- **Safe Worker Restarts**: Always verify zero active `agy` child processes inside `social-studio-worker` before restarting the container (and never run `chown` inside `social-studio-worker` since `CAP_CHOWN` is dropped).
- **PowerShell 5.1**: Use `;` (never `&&`) in Windows PowerShell commands.

## 5. Google Flow Agent Batch & Zero-Drift Guardrails
- **Two-Phase Scene Batching (3–4x Faster)**: In Google Flow (`FLOW_VIDEO`), use the **Google Flow Agent Side Panel** (`Toggle Agent ON` -> `Use side panel`) with canonically named `@char_*` / `@env_*` assets to (1) batch-generate all FREE start-frame images for a scene (`x1`, `0` cr) and verify them in one contact sheet via `read_file`, then (2) launch credit-gated paid videos in **parallel waves of max 3 clips** (`preflight-scene` first, **`x1`** + locked model verified, sequential one-by-one `collect-scene` downloads).
- **Flow Agent Error Recovery**: Never spam Retry on `"Something went wrong"` (prevents ghost credit drain). Split batches to `<= 3` items or immediately toggle `Flow agent` OFF and run parallel direct `Frames`/`Ingredients` mode (`x1`).
- **Anti-Drift Character & Mustache Lock**: NEVER chain more than **1 consecutive** video last-frame bridge hop (compounding drift erases mustaches/hair/accessories). Re-anchor every 2nd part from verified `@char_*`-locked start frames, repeat explicit facial-hair/accessory locks verbatim in every video prompt, and pass the 5-Point Character QA Checklist (`mustache/bindi/tilak`, `hair/headgear`, `left/right accessory side`, `wardrobe`, `speaker lip-sync isolation`) on 4 sampled frames per clip.
