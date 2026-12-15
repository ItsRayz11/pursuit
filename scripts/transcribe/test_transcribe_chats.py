import unittest

from transcribe_chats import audio_name, rewrite_line


class RewriteLine(unittest.TestCase):
    T = {"PTT-20261211-WA0003.opus": "salam", "00000012-AUDIO-2026-12-11-15-45-10.opus": "card chahiye"}

    def test_android_voice_note(self):
        self.assertEqual(rewrite_line("11/12/26, 3:45 PM - Ali: PTT-20261211-WA0003.opus (file attached)", self.T),
                         "11/12/26, 3:45 PM - Ali: (voice note) salam")

    def test_ios_voice_note(self):
        self.assertEqual(rewrite_line("[11/12/2026, 15:45:10] Ali: ‎<attached: 00000012-AUDIO-2026-12-11-15-45-10.opus>", self.T),
                         "[11/12/2026, 15:45:10] Ali: (voice note) card chahiye")

    def test_image_unchanged(self):
        line = "11/12/26, 3:45 PM - Ali: IMG-20261211-WA0001.jpg (file attached)"
        self.assertEqual(rewrite_line(line, self.T), line)

    def test_missing_transcript(self):
        self.assertEqual(rewrite_line("11/12/26, 3:45 PM - Ali: PTT-9.opus (file attached)", self.T),
                         "11/12/26, 3:45 PM - Ali: (voice note, not transcribed)")

    def test_plain_text_unchanged(self):
        self.assertEqual(rewrite_line("11/12/26, 3:45 PM - Ali: kal baat karte hain", self.T), "11/12/26, 3:45 PM - Ali: kal baat karte hain")

    def test_audio_name(self):
        self.assertEqual(audio_name("[1/1/26, 1:00:00] A: <attached: x-AUDIO-1.m4a>"), "x-AUDIO-1.m4a")
        self.assertIsNone(audio_name("1/1/26, 1:00 PM - A: hello"))


if __name__ == "__main__":
    unittest.main()
