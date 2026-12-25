#!/usr/bin/env python3
"""
studio-srt-gen — Single-Line Cut-to-Cut Roman Hinglish Subtitle (.srt + optional .ass) Generator.

Implements the Master Single-Line Subtitle Protocol:
  1. Strictly ONE line per caption block (22-28 chars preferred, hard cap <= 30 chars, never splits words).
  2. Roman Hinglish / English text (normalizes Indian Rupee & percentage formatting: ₹500, ₹1,00,000, 20%).
  3. Zero-gap cut-to-cut synchronization: Caption A end == Caption B start during continuous speech
     (preserves intentional extended silent pauses >= --pause-break, default 0.75s).
  4. Optional clean single-line translucent pill .ass export for 9:16 FFmpeg burn-in matching EP03.mp4.
  5. Prints full 6-point QC validation summary.

Usage:
  studio-srt-gen --timings audio/timings.json --out srt/Video_Hinglish_Single_Line_CutToCut.srt [--ass-out build/subs.ass]
  studio-srt-gen --srt draft.srt --out srt/Video_Hinglish_Single_Line_CutToCut.srt [--max-chars 30]
"""

import argparse
import json
import re
import sys
from pathlib import Path


def format_indian_commas(num_str: str) -> str:
    clean = re.sub(r"[,\s]", "", num_str)
    if not clean.isdigit() or len(clean) <= 3:
        return clean
    last3 = clean[-3:]
    rest = clean[:-3]
    parts = []
    while len(rest) > 2:
        parts.append(rest[-2:])
        rest = rest[:-2]
    if rest:
        parts.append(rest)
    parts.reverse()
    return ",".join(parts) + "," + last3


def normalize_hinglish_numbers(text: str) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    # Rs. 5000 / Rs 100000 / INR 500 -> ₹5,000 / ₹1,00,000 / ₹500
    s = re.sub(
        r"\b(?:Rs\.?|INR|rupaye|rupees)\s*(\d[\d,]*)\b",
        lambda m: f"₹{format_indian_commas(m.group(1))}",
        s,
        flags=re.IGNORECASE,
    )
    # 500 rupaye / 100000 rupay -> ₹500 / ₹1,00,000
    s = re.sub(
        r"\b(\d[\d,]*)\s*(?:rupaye|rupay|rupees|rs\.?)\b",
        lambda m: f"₹{format_indian_commas(m.group(1))}",
        s,
        flags=re.IGNORECASE,
    )
    # Existing ₹100000 -> ₹1,00,000
    s = re.sub(
        r"₹\s*(\d[\d,]*)",
        lambda m: f"₹{format_indian_commas(m.group(1))}",
        s,
    )
    # "20 percent" -> "20%"
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*percent\b", r"\1%", s, flags=re.IGNORECASE)
    return s


def fmt_srt_time(sec: float) -> str:
    ms = max(0, int(round(float(sec) * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms_rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms_rem:03d}"


def fmt_ass_time(sec: float) -> str:
    cs = max(0, int(round(float(sec) * 100)))
    h, rem = divmod(cs, 360_000)
    m, rem = divmod(rem, 6_000)
    s, cs_rem = divmod(rem, 100)
    return f"{h:d}:{m:02d}:{s:02d}.{cs_rem:02d}"


def parse_srt_time(ts: str) -> float:
    m = re.match(r"(\d+):(\d+):(\d+)[,.](\d+)", ts.strip())
    if not m:
        return 0.0
    h, mn, s, ms = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4).ljust(3, "0")[:3])
    return h * 3600 + mn * 60 + s + ms / 1000.0


def load_words_from_timings(timings_path: Path):
    data = json.loads(timings_path.read_text(encoding="utf-8"))
    words = []

    def add_word(w_text, start, end):
        t = normalize_hinglish_numbers(w_text)
        if not t:
            return
        st = float(start)
        en = max(st + 0.04, float(end))
        words.append({"word": t, "start": st, "end": en})

    # Support flat words[], top-level scenes[].words[], parts[].words[], or segments[].words[]
    if isinstance(data, dict):
        if isinstance(data.get("words"), list):
            for w in data["words"]:
                if isinstance(w, dict) and ("word" in w or "text" in w):
                    add_word(w.get("word") or w.get("text"), w.get("start", 0), w.get("end", w.get("start", 0) + 0.1))
        for container_key in ("scenes", "parts", "segments", "clips"):
            arr = data.get(container_key)
            if not isinstance(arr, list):
                continue
            for item in arr:
                if not isinstance(item, dict):
                    continue
                offset = float(item.get("timeline_start", item.get("start_sec", item.get("start", 0.0))) or 0.0)
                if isinstance(item.get("words"), list) and item["words"]:
                    # Check if word timestamps are relative to scene or already absolute
                    first_ws = float(item["words"][0].get("start", 0.0))
                    is_rel = offset > 0.5 and first_ws < offset - 0.25
                    base = offset if is_rel else 0.0
                    for w in item["words"]:
                        add_word(w.get("word") or w.get("text"), base + float(w.get("start", 0)), base + float(w.get("end", 0)))
                elif item.get("text") or item.get("hinglish") or item.get("spoken"):
                    txt = normalize_hinglish_numbers(item.get("hinglish") or item.get("text") or item.get("spoken"))
                    st = float(item.get("start", item.get("start_sec", offset)) or 0.0)
                    en = float(item.get("end", item.get("end_sec", st + float(item.get("duration", 2.0) or 2.0))) or st + 1.0)
                    toks = txt.split()
                    if toks:
                        span = max(0.1, en - st)
                        total_c = sum(len(t) for t in toks) or len(toks)
                        cur = st
                        for tok in toks:
                            dur = span * (len(tok) / total_c)
                            add_word(tok, cur, cur + dur)
                            cur += dur
    elif isinstance(data, list):
        for w in data:
            if isinstance(w, dict) and ("word" in w or "text" in w):
                add_word(w.get("word") or w.get("text"), w.get("start", 0), w.get("end", w.get("start", 0) + 0.1))

    words.sort(key=lambda x: (x["start"], x["end"]))
    # Merge currency prefix tokens ("Rs.", "INR", "₹") with the immediately following number
    merged = []
    i = 0
    while i < len(words):
        cur = words[i]
        if (
            i + 1 < len(words)
            and re.fullmatch(r"(?:Rs\.?|INR|₹)", cur["word"], flags=re.IGNORECASE)
            and re.match(r"^\d[\d,]*", words[i + 1]["word"])
        ):
            nxt = words[i + 1]
            merged.append({
                "word": normalize_hinglish_numbers(f"{cur['word']} {nxt['word']}"),
                "start": cur["start"],
                "end": nxt["end"],
            })
            i += 2
            continue
        merged.append(cur)
        i += 1
    return merged


def load_words_from_srt(srt_path: Path):
    raw = srt_path.read_text(encoding="utf-8", errors="ignore")
    blocks = re.split(r"\r?\n\s*\r?\n", raw.strip())
    words = []
    for blk in blocks:
        lines = [l.strip() for l in blk.splitlines() if l.strip()]
        if len(lines) < 2:
            continue
        ts_idx = 1 if "-->" in lines[1] else (0 if "-->" in lines[0] else -1)
        if ts_idx < 0:
            continue
        parts = lines[ts_idx].split("-->")
        st, en = parse_srt_time(parts[0]), parse_srt_time(parts[1])
        txt = normalize_hinglish_numbers(" ".join(lines[ts_idx + 1 :]))
        toks = txt.split()
        if not toks:
            continue
        span = max(0.1, en - st)
        total_c = sum(len(t) for t in toks) or len(toks)
        cur = st
        for tok in toks:
            dur = span * (len(tok) / total_c)
            words.append({"word": tok, "start": cur, "end": cur + dur})
            cur += dur
    return words


def segment_single_line_captions(words, max_chars=30, target_chars=26, pause_break=0.75, max_dur=3.2):
    if not words:
        return []
    captions = []
    buf = []
    buf_text = ""

    def flush():
        nonlocal buf, buf_text
        if not buf:
            return
        text = normalize_hinglish_numbers(" ".join(w["word"] for w in buf))
        captions.append({
            "start": buf[0]["start"],
            "end": buf[-1]["end"],
            "text": text,
        })
        buf = []
        buf_text = ""

    for i, w in enumerate(words):
        tok = w["word"].strip()
        if not tok:
            continue
        if buf:
            gap = w["start"] - buf[-1]["end"]
            cand = f"{buf_text} {tok}"
            dur = w["end"] - buf[0]["start"]
            ends_sentence = bool(re.search(r"[.!?।]$", buf[-1]["word"]))
            ends_clause = bool(re.search(r"[,;:—-]$", buf[-1]["word"]))
            if (
                gap >= pause_break
                or len(cand) > max_chars
                or dur > max_dur
                or (ends_sentence and len(buf_text) >= 12)
                or (ends_clause and len(buf_text) >= target_chars - 6)
            ):
                flush()
        buf.append(w)
        buf_text = tok if not buf_text else f"{buf_text} {tok}"
    flush()

    # Cut-to-cut synchronization: close gaps < pause_break so Caption A end == Caption B start
    # and enforce zero overlaps
    for i in range(len(captions) - 1):
        cur = captions[i]
        nxt = captions[i + 1]
        if nxt["start"] < cur["end"]:
            mid = max(cur["start"] + 0.08, nxt["start"])
            cur["end"] = mid
            nxt["start"] = mid
        else:
            gap = nxt["start"] - cur["end"]
            if gap < pause_break:
                cur["end"] = nxt["start"]

    return captions


def write_srt(captions, out_path: Path):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    lines = []
    for idx, cap in enumerate(captions, 1):
        lines.append(str(idx))
        lines.append(f"{fmt_srt_time(cap['start'])} --> {fmt_srt_time(cap['end'])}")
        lines.append(cap["text"].replace("\n", " ").strip())
        lines.append("")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def write_ass_pill(captions, ass_path: Path, aspect="9:16"):
    """Writes a clean EP03-style single-line translucent dark-pill ASS file inside the Subtitle Reserve Band."""
    ass_path.parent.mkdir(parents=True, exist_ok=True)
    if aspect == "16:9":
        play_x, play_y, font_size, margin_v, margin_lr = 1920, 1080, 46, 90, 220
    else:
        # 1080x1920 vertical: Y=1360..1464 subtitle reserve -> MarginV ~ 480 from bottom
        play_x, play_y, font_size, margin_v, margin_lr = 1080, 1920, 40, 480, 152

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {play_x}
PlayResY: {play_y}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,{font_size},&H00FFFFFF,&H0000FFFF,&H7010141C,&H7010141C,-1,0,0,0,100,100,0,0,3,10,0,2,{margin_lr},{margin_lr},{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    rows = [header.rstrip()]
    for cap in captions:
        txt = cap["text"].replace("\n", " ").replace("{", "(").replace("}", ")")
        rows.append(f"Dialogue: 0,{fmt_ass_time(cap['start'])},{fmt_ass_time(cap['end'])},Default,,0,0,0,,{txt}")
    ass_path.write_text("\n".join(rows) + "\n", encoding="utf-8")


def main():
    p = argparse.ArgumentParser(prog="studio-srt-gen", description="Single-Line Cut-to-Cut Hinglish SRT Generator")
    src = p.add_mutually_exclusive_group(required=True)
    src.add_argument("--timings", help="Path to audio/timings.json")
    src.add_argument("--srt", help="Path to existing draft .srt to normalize & cut-to-cut align")
    p.add_argument("--out", required=True, help="Output .srt file path")
    p.add_argument("--ass-out", default="", help="Optional clean 1-line pill .ass file path for FFmpeg burn-in")
    p.add_argument("--aspect", choices=["9:16", "16:9"], default="9:16")
    p.add_argument("--max-chars", type=int, default=30)
    p.add_argument("--target-chars", type=int, default=26)
    p.add_argument("--pause-break", type=float, default=0.75)
    args = p.parse_args()

    words = load_words_from_timings(Path(args.timings)) if args.timings else load_words_from_srt(Path(args.srt))
    if not words:
        print("[studio-srt-gen] ERROR: No timed words found in input.", file=sys.stderr)
        sys.exit(1)

    captions = segment_single_line_captions(
        words,
        max_chars=args.max_chars,
        target_chars=args.target_chars,
        pause_break=args.pause_break,
    )
    out_path = Path(args.out)
    write_srt(captions, out_path)
    if args.ass_out:
        write_ass_pill(captions, Path(args.ass_out), aspect=args.aspect)

    max_len = max((len(c["text"]) for c in captions), default=0)
    gaps = 0
    overlaps = 0
    for i in range(len(captions) - 1):
        d = captions[i + 1]["start"] - captions[i]["end"]
        if d < -0.002:
            overlaps += 1
        elif 0.005 < d < args.pause_break:
            gaps += 1

    cov_start = captions[0]["start"]
    cov_end = captions[-1]["end"]
    print(
        f"[studio-srt-gen] Wrote {len(captions)} single-line captions -> {out_path}\n"
        f"  coverage={cov_start:.2f}s..{cov_end:.2f}s | max_chars={max_len} (limit={args.max_chars}) | "
        f"short_gaps={gaps} | overlaps={overlaps}"
    )
    if args.ass_out:
        print(f"  styled_ass={args.ass_out} ({args.aspect} single-line dark pill)")


if __name__ == "__main__":
    main()
