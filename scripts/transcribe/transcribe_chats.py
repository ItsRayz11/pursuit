"""
Turns the voice notes in WhatsApp chat exports into text, on this computer only.

    python scripts/transcribe/transcribe_chats.py [folder] [--out folder] [--model small|medium] [--sample 10]

For every export .zip in the folder (made with WhatsApp's Export chat > Include media), the chat text is written to
<out>/<zip name>.with-voice.txt with each voice note replaced by "(voice note) <its words>". Upload those files on Pursuit's
Import chats page. Nothing is sent anywhere: the speech model runs here, and only the first run downloads it.

--sample N transcribes N random voice notes and writes accuracy-sample.csv instead, to check the words before relying on them.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import random
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_IN = HERE.parents[2] / "WhatsApp System" / "Chat Exports"  # Lead Work/WhatsApp System/Chat Exports, outside the repo
CACHE = HERE / ".cache"
AUDIO = re.compile(r"\.(opus|m4a|ogg|mp3|aac)$", re.I)
BIDI = re.compile("[‎‏‪-‮⁦-⁩]")
# Android: "PTT-20261211-WA0003.opus (file attached)"; iPhone: "<attached: 00000012-AUDIO-2026-12-11-15-45-10.opus>"
ATTACHED = re.compile(r"^(?P<head>.*?:\s)(?:(?P<a>\S+) \(file attached\)|<attached: (?P<i>[^>]+)>)\s*$")


def audio_name(line: str) -> str | None:
    m = ATTACHED.match(BIDI.sub("", line))
    name = m and (m.group("a") or m.group("i"))
    return name if name and AUDIO.search(name) else None


def rewrite_line(line: str, transcripts: dict[str, str]) -> str:
    name = audio_name(line)
    if not name:
        return line
    head = ATTACHED.match(BIDI.sub("", line)).group("head")
    words = transcripts.get(name, "").strip()
    return f"{head}(voice note) {words}" if words else f"{head}(voice note, not transcribed)"


def chat_entry(z: zipfile.ZipFile) -> str | None:
    txt = [n for n in z.namelist() if n.lower().endswith(".txt")]
    best = [n for n in txt if Path(n).name == "_chat.txt" or Path(n).name.lower().startswith("whatsapp chat")]
    return (best or txt or [None])[0]


class Transcriber:
    def __init__(self, model: str):
        from faster_whisper import WhisperModel  # imported here so --help and the tests work without it

        print(f"Loading the {model} speech model (the first run downloads it)...", flush=True)
        self.model = WhisperModel(model, device="cpu", compute_type="int8")
        CACHE.mkdir(exist_ok=True)

    def __call__(self, data: bytes, suffix: str) -> str:
        key = CACHE / f"{hashlib.sha256(data).hexdigest()}.txt"
        if key.exists():
            return key.read_text(encoding="utf-8")
        tmp = CACHE / f"current{suffix}"
        tmp.write_bytes(data)
        try:
            segments, _ = self.model.transcribe(str(tmp), language="ur", vad_filter=True)
            text = " ".join(s.text.strip() for s in segments).strip()
        finally:
            tmp.unlink(missing_ok=True)
        key.write_text(text, encoding="utf-8")
        return text


def run(src: Path, out: Path, model: str, sample: int) -> int:
    zips = sorted(src.glob("*.zip"))
    if not zips:
        print(f"No .zip exports in {src}")
        return 1
    out.mkdir(parents=True, exist_ok=True)
    t = Transcriber(model)
    if sample:
        notes = [(z, n) for z in zips for n in zipfile.ZipFile(z).namelist() if AUDIO.search(n)]
        rows = []
        for z, n in random.sample(notes, min(sample, len(notes))):
            with zipfile.ZipFile(z) as f:
                rows.append({"file": f"{z.name} / {n}", "transcript": t(f.read(n), Path(n).suffix), "ok?": ""})
        with open(out / "accuracy-sample.csv", "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=["file", "transcript", "ok?"])
            w.writeheader()
            w.writerows(rows)
        print(f"Wrote {len(rows)} voice notes to {out / 'accuracy-sample.csv'}. Listen to each, then write yes or no under ok?.")
        return 0
    for z in zips:
        with zipfile.ZipFile(z) as f:
            entry = chat_entry(f)
            if not entry:
                print(f"Skipped {z.name}: no chat text inside")
                continue
            lines = f.read(entry).decode("utf-8-sig").splitlines()
            names = {n: n for n in (audio_name(l) for l in lines) if n}
            members = {Path(m).name: m for m in f.namelist()}
            transcripts = {n: t(f.read(members[n]), Path(n).suffix) for n in names if n in members}
        target = out / f"{z.stem}.with-voice.txt"
        target.write_text("\n".join(rewrite_line(l, transcripts) for l in lines) + "\n", encoding="utf-8")
        print(f"{z.name}: {len(transcripts)} voice notes -> {target.name}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("folder", nargs="?", type=Path, default=DEFAULT_IN)
    p.add_argument("--out", type=Path)
    p.add_argument("--model", default="small", choices=["small", "medium"])
    p.add_argument("--sample", type=int, default=0)
    a = p.parse_args()
    return run(a.folder, a.out or a.folder / "transcribed", a.model, a.sample)


if __name__ == "__main__":
    sys.exit(main())
