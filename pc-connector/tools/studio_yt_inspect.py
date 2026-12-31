#!/usr/bin/env python3
"""
studio-yt-inspect — Sanctioned Official YouTube Video Metadata, Chapters & Transcript Reader.
0 credits • Uses Social Studio's authenticated YouTube Data API v3 + signed-in caption track reader
so chats on the Cloud VM never hit DevToolsActivePort errors or raw unauthenticated yt-dlp walls.

Usage:
  studio-yt-inspect "https://youtu.be/pKnGg-iKUbY"
  studio-yt-inspect "https://www.youtube.com/watch?v=pKnGg-iKUbY" --json
  studio-yt-inspect "https://youtu.be/pKnGg-iKUbY" --out /tmp/yt_transcript.txt
"""
import argparse
import json
import os
import sys
import urllib.parse
import urllib.request


def main():
    parser = argparse.ArgumentParser(
        description="Inspect a YouTube URL (Title, Channel, Duration, Chapters, Description & Transcript)"
    )
    parser.add_argument("url", help="YouTube video or Shorts URL (or 11-char video ID)")
    parser.add_argument("--json", action="store_true", help="Output raw structured JSON")
    parser.add_argument("--out", help="Optional path to save the formatted inspection report")
    args = parser.parse_args()

    proxy_base = (os.environ.get("SOCIAL_STUDIO_TTS_PROXY_URL") or "").strip().rstrip("/")
    if not proxy_base:
        print(
            "ERROR: SOCIAL_STUDIO_TTS_PROXY_URL is not set in this environment.",
            file=sys.stderr,
        )
        sys.exit(2)

    endpoint = f"{proxy_base}/api/youtube/inspect?url={urllib.parse.quote(args.url, safe='')}"
    req = urllib.request.Request(endpoint, method="GET", headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        print(f"ERROR: HTTP {e.code} from YouTube inspect proxy: {body}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"ERROR: Failed to inspect YouTube URL: {e}", file=sys.stderr)
        sys.exit(1)

    if args.json:
        text_out = json.dumps(data, ensure_ascii=False, indent=2)
    else:
        lines = []
        lines.append("=== YOUTUBE VIDEO INSPECTION (SANCTIONED API) ===")
        lines.append(f"Video ID   : {data.get('videoId', '')}")
        lines.append(f"URL        : {data.get('url', '')}")
        lines.append(f"Title      : {data.get('title', '')}")
        lines.append(f"Channel    : {data.get('channelTitle', '')}")
        if data.get("durationIso"):
            lines.append(f"Duration   : {data.get('durationIso')}")
        if data.get("publishedAt"):
            lines.append(f"Published  : {data.get('publishedAt')}")
        if data.get("viewCount"):
            lines.append(
                f"Stats      : {data.get('viewCount')} views | {data.get('likeCount', '')} likes | {data.get('commentCount', '')} comments"
            )
        lines.append(f"Meta Source: {data.get('source', '')}")
        lines.append(
            f"Transcript : {data.get('transcriptStatus', 'UNAVAILABLE')}"
            + (f" ({data.get('transcriptLanguage', '')}, {data.get('transcriptSource', '')})" if data.get("transcript") else "")
        )

        chapters = data.get("chapters") or []
        if chapters:
            lines.append("\n--- CHAPTERS ---")
            for ch in chapters:
                lines.append(f"  {ch.get('timestamp', '')}  {ch.get('title', '')}")

        desc = (data.get("description") or "").strip()
        if desc:
            lines.append("\n--- DESCRIPTION ---")
            lines.append(desc[:4000])

        transcript = (data.get("transcript") or "").strip()
        if transcript:
            lines.append("\n--- TRANSCRIPT ---")
            lines.append(transcript)
        elif data.get("transcriptNote"):
            lines.append(f"\n[Transcript Note]: {data.get('transcriptNote')}")

        text_out = "\n".join(lines)

    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text_out + "\n")
    print(text_out)


if __name__ == "__main__":
    main()
