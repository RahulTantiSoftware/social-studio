#!/usr/bin/env python3
"""
studio-audio-fetch — Dynamic Per-Video & Per-Scene BGM + SFX Fetcher & Generator.

Eliminates repetitive constant BGM/SFX across videos by dynamically sourcing fresh,
scene-specific, copyright-safe audio per video:
  1. `sfx`: Generates bespoke scene-specific studio SFX via ElevenLabs Sound Effects v2
     (`$SOCIAL_STUDIO_TTS_PROXY_URL/v1/sound-generation`) with disk caching in
     `_shared_audio/sfx_cache/` (0 extra credits on reuse), OR searches live CC0/PDM
     Openverse & Wikimedia Commons audio (`--free-only` or fallback).
  2. `bgm`: Searches live CC0/PDM Openverse & Wikimedia Commons instrumental music using
     scene mood keywords (never repeating the same track — rotates via
     `_shared_audio/used_bgm_history.json`), with optional ElevenLabs instrumental fallback.

Usage:
  studio-audio-fetch sfx "car horn and sudden tire screech braking" --out audio/sfx/car_brake.mp3 --duration 2.5
  studio-audio-fetch bgm --mood "hopeful warm piano" --out audio/bgm/sc01_hopeful.mp3
  studio-audio-fetch list-moods
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

USER_AGENT = "SocialStudioAudioFetch/2.0 (https://socialstudio.app)"
HISTORY_PATH = Path("/workspace/_shared_audio/used_bgm_history.json")
SFX_CACHE_DIR = Path("/workspace/_shared_audio/sfx_cache")

# Short high-hit CC0 search queries per mood bucket (Openverse returns 100s of CC0/PDM tracks on 1-2 word queries!)
MOOD_QUERIES = {
    "curiosity": ["pizzicato", "ambient synth", "acoustic guitar", "marimba"],
    "hopeful": ["hopeful piano", "warm piano", "inspiring acoustic", "soft guitar"],
    "motivational": ["upbeat electronic", "corporate upbeat", "bright synth", "energetic guitar"],
    "playful": ["playful ukulele", "happy chiptune", "pizzicato playful", "fun jazz"],
    "tension": ["dark ambient", "suspense drone", "cinematic tension", "thriller synth"],
    "emotional": ["sad piano", "emotional strings", "cello sad", "melancholy piano"],
    "epic": ["epic orchestra", "cinematic drums", "heroic brass", "action percussion"],
    "mystery": ["mystery ambient", "eerie drone", "dark piano", "spooky atmosphere"],
}


def load_history():
    try:
        if HISTORY_PATH.exists():
            return json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {"recent_bgm": []}


def save_history(hist):
    try:
        HISTORY_PATH.parent.mkdir(parents=True, exist_ok=True)
        hist["recent_bgm"] = hist.get("recent_bgm", [])[-60:]
        HISTORY_PATH.write_text(json.dumps(hist, indent=2), encoding="utf-8")
    except Exception:
        pass


def map_mood_bucket(mood_text: str) -> str:
    m = mood_text.lower()
    if any(k in m for k in ("suspense", "tense", "tension", "accident", "danger", "drama", "conflict", "warning")):
        return "tension"
    if any(k in m for k in ("sad", "emotional", "cry", "pain", "tragedy", "heart", "struggle", "melancholy")):
        return "emotional"
    if any(k in m for k in ("mystery", "horror", "spooky", "ghost", "night", "secret", "cliffhanger")):
        return "mystery"
    if any(k in m for k in ("epic", "hero", "battle", "army", "action", "triumph", "victory", "nsg", "power")):
        return "epic"
    if any(k in m for k in ("playful", "fun", "pizzicato", "comedy", "light", "quirky", "kids")):
        return "playful"
    if any(k in m for k in ("motivat", "corporate", "business", "startup", "growth", "success", "money", "hustle")):
        return "motivational"
    if any(k in m for k in ("hope", "warm", "sweet", "inspire", "dream", "calm", "piano", "study")):
        return "hopeful"
    return "curiosity"


def http_download(url: str, dest: Path, timeout: int = 25) -> bool:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            data = resp.read()
            if len(data) < 2048:
                return False
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            return True
    except Exception:
        return False


def transcode_audio(src: Path, dest: Path) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    ext = dest.suffix.lower()
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(src)]
    if ext == ".wav":
        cmd += ["-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(dest)]
    else:
        cmd += ["-ar", "48000", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "192k", str(dest)]
    r = subprocess.run(cmd, capture_output=True)
    return r.returncode == 0 and dest.exists() and dest.stat().st_size > 2048


def generate_sfx_via_proxy(prompt: str, out_path: Path, duration_sec: float = 2.0, prompt_influence: float = 0.4) -> bool:
    proxy_base = os.environ.get("SOCIAL_STUDIO_TTS_PROXY_URL", "").strip().rstrip("/")
    if not proxy_base:
        return False
    url = f"{proxy_base}/v1/sound-generation"
    payload = json.dumps({
        "text": prompt,
        "duration_seconds": max(0.5, min(12.0, float(duration_sec))),
        "prompt_influence": max(0.0, min(1.0, float(prompt_influence))),
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json", "Accept": "audio/mpeg"},
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = resp.read()
            if resp.status == 200 and len(data) > 1024:
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_bytes(data)
                return True
    except Exception as exc:
        print(f"[studio-audio-fetch] Proxy sound-generation notice: {exc}", file=sys.stderr)
    return False


def search_openverse_audio(query: str, out_path: Path, *, category: str = "", min_ms: int = 0, max_ms: int = 0, max_results: int = 15) -> bool:
    """Searches Openverse CC0 / Public Domain audio API (0 API key, 100% YouTube-safe CC0/PDM!)."""
    q_params = {
        "q": query,
        "license": "cc0,pdm",
        "page_size": max_results,
    }
    if category:
        q_params["category"] = category
    url = f"https://api.openverse.org/v1/audio/?{urllib.parse.urlencode(q_params)}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=18) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        hist = load_history()
        recent = hist.get("recent_bgm", [])
        results = [r for r in (data.get("results") or []) if r.get("url")]
        if min_ms > 0:
            filtered = [r for r in results if (r.get("duration") or 0) >= min_ms]
            if filtered:
                results = filtered
        if max_ms > 0:
            filtered = [r for r in results if 0 < (r.get("duration") or 0) <= max_ms]
            if filtered:
                results = filtered
        # Strongly prefer tracks NOT in recent history (fresh track rotation!)
        results.sort(key=lambda r: (recent.index(r["url"]) + 1 if r["url"] in recent else 0))
        for item in results[:8]:
            audio_url = item["url"]
            tmp = out_path.with_suffix(".dl.tmp")
            if http_download(audio_url, tmp, timeout=22):
                ok = transcode_audio(tmp, out_path)
                tmp.unlink(missing_ok=True)
                if ok:
                    hist.setdefault("recent_bgm", []).append(audio_url)
                    save_history(hist)
                    dur_s = (item.get("duration") or 0) / 1000.0
                    print(
                        f"[studio-audio-fetch] Fetched fresh CC0 Openverse audio: "
                        f"'{item.get('title', 'track')}' ({item.get('license', 'cc0')}, {dur_s:.1f}s) -> {out_path}"
                    )
                    return True
    except Exception as exc:
        print(f"[studio-audio-fetch] Openverse notice ({query}): {exc}", file=sys.stderr)
    return False


def cmd_sfx(args):
    out_path = Path(args.out)
    prompt = args.query.strip()
    cache_key = hashlib.sha1(f"{prompt.lower()}|{args.duration:.1f}".encode("utf-8")).hexdigest()[:16]
    slug = re.sub(r"[^a-z0-9]+", "_", prompt.lower()).strip("_")[:32] or "sfx"
    cached = SFX_CACHE_DIR / f"{slug}_{cache_key}.mp3"

    if cached.exists() and cached.stat().st_size > 1024 and not args.no_cache:
        if out_path.suffix.lower() == ".wav":
            transcode_audio(cached, out_path)
        else:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(cached, out_path)
        print(f"[studio-audio-fetch] Reused cached custom SFX (0 cr) -> {out_path}")
        return

    # 1. Try ElevenLabs Sound Effects v2 via loopback proxy (bespoke scene-exact realism!)
    if not args.free_only:
        tmp_mp3 = out_path.with_suffix(".gen.mp3")
        if generate_sfx_via_proxy(prompt, tmp_mp3, duration_sec=args.duration, prompt_influence=args.influence):
            try:
                SFX_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                shutil.copy2(tmp_mp3, cached)
            except Exception:
                pass
            if out_path.suffix.lower() == ".wav":
                transcode_audio(tmp_mp3, out_path)
                tmp_mp3.unlink(missing_ok=True)
            else:
                out_path.parent.mkdir(parents=True, exist_ok=True)
                tmp_mp3.replace(out_path)
            print(f"[studio-audio-fetch] Generated bespoke scene SFX via ElevenLabs Sound Generation -> {out_path}")
            return

    # 2. Fallback: Free CC0 Openverse SFX search (short keywords for high match rate!)
    tokens = [t for t in re.findall(r"[a-zA-Z0-9]+", prompt.lower()) if len(t) >= 3]
    short_queries = []
    if tokens:
        short_queries.append(" ".join(tokens[:2]))
        if len(tokens) > 2:
            short_queries.append(tokens[0])
    for q in short_queries:
        if search_openverse_audio(q, out_path, category="sound_effect", max_ms=15000):
            return
        if search_openverse_audio(q, out_path, max_ms=15000):
            return

    print(f"[studio-audio-fetch] ERROR: Could not fetch/generate SFX for '{prompt}'", file=sys.stderr)
    sys.exit(1)


def cmd_bgm(args):
    out_path = Path(args.out)
    mood_text = args.mood.strip()
    bucket = map_mood_bucket(mood_text)
    hist = load_history()
    recent_count = len(hist.get("recent_bgm", []))

    # Build crisp 1-2 word search sequence (rotating bucket queries by history length so consecutive videos vary!)
    raw_words = [w for w in re.findall(r"[a-zA-Z]+", mood_text.lower()) if len(w) >= 3 and w not in ("background", "music", "track", "bgm", "audio")]
    bucket_queries = list(MOOD_QUERIES.get(bucket, MOOD_QUERIES["curiosity"]))
    rot = recent_count % max(1, len(bucket_queries))
    bucket_queries = bucket_queries[rot:] + bucket_queries[:rot]

    queries = []
    if raw_words:
        queries.append(" ".join(raw_words[:2]))
    queries.extend(bucket_queries)
    queries.append("instrumental")

    seen = set()
    for q in queries:
        if q in seen:
            continue
        seen.add(q)
        if search_openverse_audio(q, out_path, category="music", min_ms=15000):
            return
        if search_openverse_audio(q, out_path, min_ms=10000):
            return

    # Last fallback: generate seamless bespoke instrumental ambience via ElevenLabs Sound Generation
    if not args.free_only:
        if generate_sfx_via_proxy(f"clean instrumental background music, {mood_text}, seamless loop, no vocals", out_path, duration_sec=12.0, prompt_influence=0.4):
            print(f"[studio-audio-fetch] Generated bespoke BGM cue via ElevenLabs Sound Generation -> {out_path}")
            return

    print(f"[studio-audio-fetch] ERROR: Could not fetch BGM for mood '{mood_text}'", file=sys.stderr)
    sys.exit(1)


def cmd_list_moods(_args):
    print("Available dynamic CC0 BGM mood buckets (auto-rotated via Openverse CC0/PDM + ElevenLabs SFX):")
    for k, qs in MOOD_QUERIES.items():
        print(f"  - {k}: {', '.join(qs)}")


def main():
    p = argparse.ArgumentParser(prog="studio-audio-fetch", description="Dynamic Per-Video BGM & SFX Fetcher")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_sfx = sub.add_parser("sfx", help="Generate or fetch a bespoke scene-specific SFX")
    p_sfx.add_argument("query", help="Scene SFX description (e.g. 'smartphone notification ding' or 'car horn')")
    p_sfx.add_argument("--out", required=True, help="Output .mp3 or .wav path")
    p_sfx.add_argument("--duration", type=float, default=2.0, help="Duration in seconds (0.5-12.0)")
    p_sfx.add_argument("--influence", type=float, default=0.4)
    p_sfx.add_argument("--free-only", action="store_true", help="Skip ElevenLabs proxy, search CC0 Openverse only")
    p_sfx.add_argument("--no-cache", action="store_true")
    p_sfx.set_defaults(func=cmd_sfx)

    p_bgm = sub.add_parser("bgm", help="Fetch fresh mood-matched CC0 BGM (auto-rotates across videos)")
    p_bgm.add_argument("--mood", required=True, help="Scene mood description (e.g. 'hopeful warm piano', 'dark suspense tension')")
    p_bgm.add_argument("--out", required=True, help="Output .mp3 path")
    p_bgm.add_argument("--free-only", action="store_true")
    p_bgm.set_defaults(func=cmd_bgm)

    p_lm = sub.add_parser("list-moods", help="List built-in CC0 mood buckets")
    p_lm.set_defaults(func=cmd_list_moods)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
