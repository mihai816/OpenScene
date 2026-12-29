# Clip notes

OpenScene looks at each new video in the background and writes down what it shows, who is there and the best moments. The agent reads these notes to choose among many videos.

- **Model:** Settings → Clip notes. Claude Sonnet by default, or a local Ollama model that can see. Claude needs "Let Claude look at my footage".
- **Look again:** "Describe again" in the media library looks at every video again. Labels you corrected stay.
- **Correct a label:** click it under the video. The agent then uses your name for it.
- **What is said:** off by default. When on, Whisper writes down the first 3 minutes on this computer and the words go to the chosen model with the pictures. Notes can then contain things that were said, and the chat model reads the notes. Turning it off hides the notes it helped to write, except labels you corrected. Switching from a local model to Claude turns it off, so it has to be allowed again for Anthropic.

Each video gives one sheet of up to 12 pictures. The model first describes the objects and what moves, then weighs up to three names, then chooses one.

## Test on real footage, 2026-12-29

15 gym clips, one run each. The right answers were decided by looking at the frames.

| Model | 4–9 small pictures, name at once | 12 larger pictures, movement first |
| --- | --- | --- |
| Claude Sonnet | 12 | 14 |
| Claude Haiku | 4 | 11 |
| `qwen3.5:9b` | 2 | 8 |
| `qwen3.8:27b` | not tested | 3 |
| `qwen3-vl:8b` | 1 | 3 |

The Claude runs used the same pictures outside the app, except Haiku's first column, which is what the app had saved. The local models in the second column got 12 separate pictures. Through the app itself, with one sheet per video, `qwen3.5:9b` named 7 of 15 correctly in 155 seconds. Claude has not been run through the app with the new method yet. A difference of one or two clips means little.
