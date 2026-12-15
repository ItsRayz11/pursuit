# Voice notes to text (runs on your computer only)

Pursuit reads only the text of WhatsApp chats. This script turns the voice notes inside exported chats into text, so drafts can use what the lead said in them. It runs offline. The audio never leaves this computer, and nothing is paid for.

## One-time setup

```powershell
pip install --user faster-whisper "av==16.1.0"
```

PyAV is pinned because PyAV 19 breaks faster-whisper 1.2.1's audio decoding (tested 2026-12-15). A later faster-whisper may lift this.

The first run downloads the speech model from Hugging Face: about 0.5 GB for `small`, about 1.5 GB for `medium`. After that it works offline.

## Each time

1. On the phone, open the chat › More › **Export chat** › **Include media**. Save the .zip files into `Lead Work/WhatsApp System/Chat Exports/`. That folder is outside the Pursuit code, so the chats never go to GitHub.
2. From the `pursuit` folder, run:

   ```powershell
   python scripts/transcribe/transcribe_chats.py
   ```

   This writes `Chat Exports/transcribed/<chat>.with-voice.txt`. Each voice note becomes `(voice note) <its words>`.
3. In Pursuit, open **Follow-ups › Import chats** and upload the `.with-voice.txt` files.

Voice notes already transcribed are remembered in `scripts/transcribe/.cache/` (git-ignored), so running it again is quick.

## Check the accuracy first

Before relying on it, run:

```powershell
python scripts/transcribe/transcribe_chats.py --sample 10
```

Then open `Chat Exports/transcribed/accuracy-sample.csv`, listen to each voice note and write `yes` or `no` under `ok?`. If fewer than 8 of 10 are usable, try `--model medium`, which is slower but more accurate. If that's still below 8 of 10, keep importing chats without media.

Urdu voice notes come out in Urdu script, not Roman Urdu. Pursuit's AI reads both.
