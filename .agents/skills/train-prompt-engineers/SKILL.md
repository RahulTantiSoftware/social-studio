---
name: train-prompt-engineers
description: >-
  Use this skill to upgrade, train, or verify all user Prompt Engineer (`prompt-eng-*`)
  sessions inside `social-studio-worker` using Senior Prompt Engineer v2 anti-drift
  best practices and golden Hinglish/English routing regression tests.
---

# Train & Verify All User Prompt Engineer Chats

## When to Run
- After updating `pc-connector/src/promptEngineer.js` or `pc-connector/src/agyRunner.js`.
- After adding or rebranding a creator workspace under `D:\Social Studio\`.
- Whenever any channel's Prompt Engineer shows routing drift, verbose rewrites (>260 words), or stale rules.

## Procedure

1. **Verify Worker Idle State (Mandatory)**
   Confirm zero active `agy` child processes are running inside `social-studio-worker`:
   ```powershell
   wsl -d Ubuntu-24.04 -- docker exec social-studio-worker sh -c "ps aux | grep -E 'agy|node' | grep -v grep"
   ```

2. **Run Syntax Checks & Golden 19-Case Routing Regression Suite**
   Run `node --check` on `pc-connector/src/{promptEngineer,agyRunner,index}.js` and run the reusable regression suite:
   ```powershell
   Set-Location "c:\Social Media app\pc-connector"; node test-router.mjs
   ```

3. **Sync Updated `pc-connector` into `social-studio-worker`**
   Copy updated files via `docker cp` and restart cleanly ONLY when zero `agy` child processes are active (never run `chown` since `CAP_CHOWN` is dropped in the hardened container):
   ```powershell
   wsl -d Ubuntu-24.04 -- sh -c "docker cp '/mnt/c/Social Media app/pc-connector/src/promptEngineer.js' social-studio-worker:/app/pc-connector/src/promptEngineer.js && docker cp '/mnt/c/Social Media app/pc-connector/src/agyRunner.js' social-studio-worker:/app/pc-connector/src/agyRunner.js && docker cp '/mnt/c/Social Media app/pc-connector/train-all-prompt-engineers.mjs' social-studio-worker:/app/pc-connector/train-all-prompt-engineers.mjs && docker cp '/mnt/c/Social Media app/pc-connector/test-router.mjs' social-studio-worker:/app/pc-connector/test-router.mjs && docker restart social-studio-worker && sleep 5 && docker logs --tail 20 social-studio-worker"
   ```
   Confirm startup logs show `Connected to Cloud Server!` and `ElevenLabs voices synced`.

4. **Train Every User `prompt-eng-*` Session (Channel-Isolated)**
   Run the reusable batch trainer inside `social-studio-worker` (safe even while other workspaces are rendering VIDEO turns):
   ```powershell
   wsl -d Ubuntu-24.04 -- docker exec -u studio -w /app/pc-connector social-studio-worker node train-all-prompt-engineers.mjs
   ```
   Verify every workspace exits `0` with `REPLY=PROMPT_ENGINEER_READY` and `TRAIN_ALL_PROMPT_ENGINEERS_DONE: N/N upgraded to v2`.

5. **Verify Zero Leaks & Clean Live State**
   Check `docker logs --tail 30 social-studio-worker` to confirm zero `[sync-cli]` leaks to `prompt-eng-*` and zero startup/runtime errors.
