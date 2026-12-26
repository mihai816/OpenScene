# Word-timed captions

Captions can light the word being said and arrive with a short pop, fade or slide. `src/shared/captionWords.ts` holds the timing, grouping and animation rules; the Program Monitor and the FFmpeg export both read them.

- `captionProjectEdit` transcribes the audible clips on a timeline locally, times each word and saves a captioned child edit. It needs whisper.cpp and its model from Settings → Local Tools. The transcript stays on the computer.
- `captions.restyle` changes every speech caption in one operation: preset, words per caption, highlight colour, animation, capitals, size, placement and font. Manual titles are left alone.
- Word times are saved on each title as offsets from its own start, so moving a caption moves its words. Correcting a word keeps the times. Changing the number of words drops them, and they are estimated from word length instead.
- Captions from AutoClip, imported subtitle files and older projects have no measured words. They can still be regrouped and highlighted using estimated times.
- Captions split earlier are rejoined line by line before a new split, so changing the words per caption works in both directions. Pieces restyled by hand stay separate.
- Languages written without spaces keep each phrase whole; they are not split into words.

Each word is a separate draw in the export. A minute of speech adds about a second to a short export; ten minutes of captions starts noticeably slower.
