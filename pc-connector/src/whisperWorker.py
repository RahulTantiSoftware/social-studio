import json
import os
import sys

# Ensure clean UTF-8 stdio
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
CACHE_DIR = os.environ.get(
    "WHISPER_CACHE_DIR",
    os.path.join(os.path.expanduser("~"), ".gemini", "whisper-cache"),
)

os.makedirs(CACHE_DIR, exist_ok=True)
model = None


def get_model():
    global model
    if model is None:
        from faster_whisper import WhisperModel

        model = WhisperModel(
            MODEL_NAME,
            device="cpu",
            compute_type=COMPUTE_TYPE,
            download_root=CACHE_DIR,
            cpu_threads=int(os.environ.get("WHISPER_CPU_THREADS", "4")),
        )
    return model


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


emit({"ready": True, "model": MODEL_NAME})

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    req_id = ""
    try:
        req = json.loads(line)
        req_id = str(req.get("id", ""))
        audio_path = req.get("path", "")
        lang = req.get("language", "auto")
        if not audio_path or not os.path.exists(audio_path):
            emit({"id": req_id, "error": "Audio file missing"})
            continue

        whisper_model = get_model()
        lang_arg = None if not lang or lang == "auto" else lang
        segments, info = whisper_model.transcribe(
            audio_path,
            language=lang_arg,
            beam_size=3,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
        )
        text = " ".join(seg.text.strip() for seg in segments if seg.text and seg.text.strip()).strip()
        emit({
            "id": req_id,
            "text": text,
            "language": getattr(info, "language", lang_arg or ""),
        })
    except Exception as exc:
        emit({"id": req_id, "error": str(exc)})
