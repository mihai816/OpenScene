# Stable builds

Keep one installed copy of OpenScene for real work and change the code in another.

| | Installed app | `npm run dev` |
| --- | --- | --- |
| Data folder on Windows | `%APPDATA%\OpenScene` | `%APPDATA%\OpenScene-dev` |
| Updates | Install a newer build over it | None |

Projects, settings, provider keys and the transcription runtime are separate, so set
up each copy once. Both can run at the same time. `--user-data-dir` still selects any
other folder for a source run.

A project saved in a folder of your choice is an ordinary folder that either copy can
open. Duplicate it before opening it in the development app: unfinished work may save
something the installed version cannot read.

## Make an installer

Commit your changes, then run this in the checkout:

```bash
npm ci
git submodule update --init
npm run package:stable
```

The installer is written to `dist/`. Its version contains the date and commit, such as
`0.12.0-stable.20261226.g3a381f2`, and the app shows it under its update settings.

Windows builds need the Visual Studio C++ Build Tools with the x64 and ARM64 compilers.
The installer is unsigned, so SmartScreen may ask before it runs.

To move to a newer build, close OpenScene and run the new installer; projects and
settings stay. To go back, run an older installer, so keep the last one that worked.

`electron-builder.stable.yml` removes the update feed used by public releases. Without
that, an installed build would offer to replace itself with the next public release.
The `package` script and the release workflow are unchanged.
