# AIME demo video

The launch demo, cut from the real app running locally.

| File | What it is |
|---|---|
| `AIME-demo-heart.mp4` | The final cut, 41s, narrated with the `af_heart` voice |
| `AIME-demo-vo.mp4` | Same cut with the `am_onyx` voice |
| `AIME-demo.mp4` | The first silent cut, 45s |
| `voiceover.txt` | The narration script |
| `title.svg`, `closing.svg` | The title and closing cards |

The mail, people and chatroom in the video are seeded demo data in the local D1 database,
not live traffic.

The narration is synthesized locally with Kokoro-82M (`onnx-community/Kokoro-82M-v1.0-ONNX`)
through `kokoro-js`, line by line, and mixed with `ffmpeg` (high-pass, compression, loudness
normalization to -16 LUFS). "AIME" is written "Amy" in the TTS text so it is spoken as the name.

Frames and intermediate renders are gitignored; re-record with Playwright from a running
`wrangler dev` if you need to change a shot.
