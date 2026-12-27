# Added fonts

Titles and captions can use a TTF or OTF file the user adds, next to the five built-in choices.

- **Adding one:** Edit → Properties → Text → Typography → Add a font file. The file is copied to `title-fonts` in the app's data folder, so the original can be moved or deleted.
- **What a project saves:** only an id such as `custom-anton-1a2b3c4d`, made from the font's name and content. On another computer the preview and the export say which font is missing. Adding the same file there gives the same id and completes the project. The font itself is not copied into the project.
- **Refused files:** variable fonts, collections (TTC), web fonts (WOFF) and fonts without outlines. In a variable font the preview would pick a weight while FFmpeg draws the file's default, often the thinnest, so a single-weight file is needed. Google Fonts keeps those in the `static` folder of a download.
- **Weight:** an added file has one weight. The Weight setting is off for it; add the bold file as its own font.
- **All captions at once:** `captions.restyle` accepts `fontFamily`.
- **The agent:** it is told the ids and names of added fonts only when there are some, and only for requests that may touch text. It cannot add a font. An id it makes up is refused.
- **Windows user names with other letters:** FFmpeg crashes on such a font path, so the app keeps a copy under `ProgramData\OpenScene\fonts` for it.

There is no button yet to remove an added font. Up to 100 are kept, 16 MB each. Whether a font may be used in a published video depends on its licence, which the app does not check.

Rules are in `src/shared/titleTypography.ts` and `inspectTitleFont` in `src/shared/fontGlyphCoverage.ts`; storage is `src/main/customTitleFonts.ts`.

## Checked on 2026-12-26

In the real app window on Windows, driven by a script with a throwaway profile and a stand-in for the file dialog: a variable font was refused with the reason, Impact was added, selected, shown in the preview and saved. A frame rendered through the export path showed the same font, size and position. FFmpeg also drew the font from the folders of users named `O'Brien` and `José 김`. Not checked: macOS, Linux, and fonts with heavy kerning or joined letters, whose width may differ slightly between preview and export.
