# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.11.2] - 2027-01-01

**The pattern tools find the right matches, and the JSON commands keep the order
of the keys.** The other fixes concern the cursor after a transform that fails,
the text styles, the hover that decodes text, and the JSON status.

### Fixed

- **Replace by Pattern…** and **Extract Matches from Selection…** count a line
  break as one `\n` in a file with Windows line endings. `^` and `$` matched
  twice per line there, so that a prefix or a suffix was added twice. A pattern
  that contains `\r` still finds the line endings as they are.
- **Replace by Pattern…** searches the selection only. It took the first 500
  matches of the document and kept the ones in the selection, so a selection
  further down had no matches.
- **Replace by Pattern…** works in a document that was never saved. It asked you
  to save the file after you had answered everything.
- In a replacement, `$10` is the first group and a `0` if there are fewer than
  ten groups, and `$<` is text if the pattern names no group, as in JavaScript.
- With the `u` or `v` flag, a pattern that can match an empty text, such as
  `x*`, no longer finds the same place 500 times in front of an emoji.
- A click on a match in the Regex Tester selects that match in a file with
  Windows line endings. The selection was off by one character for each line
  before it. The tester also says when the document was changed since, instead of
  selecting other text, and shows the document in the column where it is open.
- A subject that you edit in the Regex Tester is not the file any more that it
  was loaded from. A click on a match selected other text in that file, and a
  change of the file replaced what you had typed.
- A change of the pattern, the flags or the subject in the Regex Tester stops the
  run before it. After a pattern that does not finish, each change waited for the
  time limit of every earlier one.
- A pattern runs at once after the worker that runs the patterns has crashed. The
  first one after that was reported as too slow.
- **Format JSON** and **Minify JSON** keep the keys in the order of the text. Keys
  that are whole numbers moved to the front, also after **Sort JSON Keys**, which
  puts `"10"` before `"2"`.
- The JSON transforms keep a key that an object has twice. Only the last value was
  left.
- The JSON transforms keep the line break at the end of a file. Decoding a
  selected line keeps the one at its end, instead of joining the next line to the
  result.
- With nothing selected, the cursor stays where it is if a transform fails or you
  cancel a recipe. The word or the whole document stayed selected, so that the
  next key replaced it.
- `camelCase` and the other styles that join words convert each selected line on
  its own. They made one name of all the lines.
- **Base64 Decode** accepts a value that is broken into lines, as the `base64`
  command and email write it.
- **HTML Unescape** reads `&#128;` to `&#159;` as HTML does, so `&#147;` is `“`.
  It leaves text alone that is no reference to a character it knows, such as
  `&Lt;` and `&#1a;`. `&constructor;` became the source of a function.
- **Convert Unix Timestamp…** says that a number is too large to be a timestamp. It
  failed with `Invalid time value`.
- **Trim Trailing Whitespace** and the case styles no longer take minutes for a
  line with a very long run of spaces or capitals.
- The hover that decodes Base64 and hexadecimal appears only where the text looks
  encoded. It showed a few random characters for many plain words and numbers,
  such as `file`, `List`, `System` and `2026`.
- In a **JSON with Comments** file, the JSON status accepts comments and a comma
  after the last item, as VS Code does. It called such a file invalid.
- The JSON status reads JSON files only, and only when their text has changed. It
  read the whole document at every move of the cursor, in any language.
- **Convert Unix Timestamp…** leaves the document alone if it has changed by the
  time you choose **Replace selection**. Other text was replaced.
- The digest of a whole document is in History at once. It was missing until the
  notification with the digest was closed.
- **Insert Workspace Snippet…** says so if the editor refuses the text.

## [0.11.1] - 2026-12-25

**Going back a step in a wizard keeps what you entered.** In the Regex Tester,
**From editor** takes the text of the editor that you were last in, and closing
the tester stops the pattern that is running.

### Changed

- Going back a step in **Insert Password…**, **Insert Date / Time…** and
  **Replace by Pattern…** keeps what you entered, in that step and in the ones
  after it. A step that you came back to had its default again.
- Updated `@kkdev92/vscode-ext-kit` from 7.9.0 to 7.10.0. The production
  extension bundle grows from 203,203 to 208,361 bytes. Building the previous
  source with the new dependency accounts for 4,403 bytes, and the extension
  changes add 755 bytes. The webview scripts and the worker are byte-for-byte
  unchanged.

### Fixed

- **From editor** in the Regex Tester takes the text of the editor that you were
  last in. Since 0.3.0 it did nothing while the tester had the focus, as when you
  had just opened it or typed a pattern. After a click in the Output panel it took
  the text of that panel.
- Closing the Regex Tester stops the pattern that is running. It ran on until
  the time limit, and the message that it was abandoned came after the panel was
  closed.
- A pattern in the Regex Tester that is not valid, as while you type it, or that
  runs into the time limit no longer writes an error to the log. The tester says
  what is wrong, as before.

## [0.11.0] - 2026-12-24

**Quick Utils runs in the Agents window of VS Code.** The commands work on what
you open there, with the snippets of the folder that the open session is in.

### Added

- Quick Utils runs in the Agents window of VS Code, which did not start it
  before. Snippets come from the folder of the session that is open, and change
  with it. That window has no status bar, so a message says that a command is
  done where the editor does not show it, such as **Copied** or **Clipboard
  transformed**. The messages need VS Code 1.150 or later.
- The message that a recipe could not be saved or deleted has a **Show Log**
  button. The log has the reason.

### Changed

- Updated `@kkdev92/vscode-ext-kit` from 7.7.0 to 7.9.0. The production
  extension bundle grows from 195,081 to 203,203 bytes. Building the previous
  source with the new dependency accounts for 7,202 bytes, and the extension
  changes add 920 bytes. The webview scripts grow by 70 bytes (Regex Tester) and
  68 bytes (Scratchpad). The worker is byte-for-byte unchanged.

### Fixed

- **Report State** and **Collect Diagnostics to Output** give the version of
  Quick Utils. Since 0.3.0 they gave `unknown`.
- Counts of one are singular in English. The snippets, **Insert Lorem Ipsum…**
  and the tooltip of the selection said `1 snippets loaded`, `1 paragraphs` and
  `1 words · 1 lines`, for example.

## [0.10.1] - 2026-12-23

**Formatting JSON keeps every number as it was written.** Messages show text
from a file as text, and no longer hold up the command that shows them.

### Changed

- Updated `@kkdev92/vscode-ext-kit` from 7.6.0 to 7.7.0. The production
  extension bundle grows from 190,762 to 195,081 bytes. Building the previous
  source with the new dependency accounts for 4,344 bytes, and the extension
  changes take 25 bytes off. The webview scripts grow by 242 bytes (Regex
  Tester) and 240 bytes (Scratchpad). The worker is byte-for-byte unchanged.

### Fixed

- **Format JSON**, **Minify JSON** and **Sort JSON Keys** preserve the original
  number text, including large integer IDs, precise decimals and exponents.
  **Sort JSON Keys** also sorts numeric keys as text, so `"10"` precedes `"2"`.
- Confirmations no longer show a **Cancel** button beside **No**. The two did
  the same thing.
- A command that ends by showing a message no longer waits until the message is
  closed. A keyboard shortcut that runs several commands with `runCommands`
  now continues past **Transform Clipboard** or **Reload Workspace Snippets**.
- Text from a file no longer becomes a link in a message. VS Code draws
  `[label](command:…)` as a link that runs the command. A duplicate snippet name
  in `.quick-utils.json`, a short text that is not JSON, or a file name could
  put one into a message of **Reload Workspace Snippets**, a transform or a
  pipeline, into the JSON status, or into the progress of the Regex Tester.

## [0.10.0] - 2026-12-14

**Save a sequence of transforms and preview each step.** Run
**Quick Utils: Transform Recipes…** on a selection to build a recipe
or reuse one in the current workspace. One Undo reverses the whole edit.

### Added

- **Transform Recipes** saves a sequence of transforms in the current
  workspace. Reorder, repeat or disable steps, then preview the first
  selection after each step. One Undo restores all selections. Saved
  recipes contain only names, transform IDs and enabled flags. A recipe
  stops before editing if the input or any step's result exceeds
  4,194,304 UTF-16 code units across the selections.

### Changed

- Updated `@kkdev92/vscode-ext-kit` from 7.4.0 to 7.6.0. The production
  extension bundle grows from 175,970 to 190,762 bytes. Building the previous
  source with the new dependency accounts for 7,805 bytes. The extension
  changes add another 6,987 bytes. The worker and both webview scripts are
  byte-for-byte unchanged.

### Fixed

- Selection transforms, pipelines, pattern replacement and extraction
  now stop if the document or target ranges change while waiting for input,
  a search or confirmation. Transform Clipboard checks for a newer copy
  before writing the result.
- Invoking a history action without its row now shows a message instead
  of throwing an exception.

## [0.9.0] - 2026-12-03

**Breaking: VS Code 1.146 or later is now required**, up from 1.138, in step with
`@types/vscode` moving to `~1.146.0`. The two have to move together — `vsce`
refuses to package an extension whose `@types/vscode` outruns its
`engines.vscode`, and raising only the types would let code compile against an
API the declared floor does not have.

The floor is inherited: `@kkdev92/vscode-ext-kit` 7.3.0 raised its own
`engines.vscode` to `^1.146.0`, and every extension built on it declares at least
the same. This release also uses what the new floor brings: since VS Code 1.145
an extension can add a source to the Timeline view. Installations on an older
VS Code keep 0.8.x and stop receiving updates.

### Added

- **A Quick Utils source in the Timeline view.** Every operation run against a
  file is listed in that file's timeline, in among its saves and commits, with
  its name, the icon of its kind and, where the result was small enough to
  keep, a preview of what it produced. A row offers **Apply Again** and **Copy
  Output**, as buttons and in its context menu, and its hover shows the whole
  output. The source reads History rather than keeping a log of its own: Clear
  History empties it, `quickUtils.historySize` caps it, and it can be switched
  off from the Timeline view's filter. Operations on an untitled document, and
  operations recorded by earlier versions, are not listed.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.138.0` to `^1.146.0`, with
  `@types/vscode` at `~1.146.0` to match.
- `@kkdev92/vscode-ext-kit` `^7.2.0` → `^7.4.0`. 7.3.0 raises the VS Code floor
  and teaches the kit's test mock about timeline providers; nothing it puts in
  an extension changed. 7.4.0 fixes behaviour this extension inherits (see
  Fixed below) and shares more code between the kit's own parts.

  **The bundle grows by 1,024 bytes (174,946 → 175,970), and the growth is
  accounted for.** Built against each kit version and compared, this
  extension's own code adds 1,688 bytes: the Timeline source (1,291) and its
  registration (202), the identifiers its menus match on (99), the file's URI
  in History (52) and the hover text History now shares with it (44). The kit
  takes 664 back. Under 7.3.0 every kit module contributes the same bytes as
  under 7.2.0. Under 7.4.0 the bundle includes five kit modules it did not
  (1,968 bytes), and 27 others change by −2,632 in sum, most of it where the
  kit's services, commands and quick input now share one implementation. The
  two webview scripts grow by 302 and 298 bytes, all of it the kit's webview
  client and protocol. The regex worker is byte-for-byte what 0.8.0 shipped.
  `KIT_VERSION` now reads `7.4.0`.
- History notes which file each operation ran against as a URI, next to the
  file's name. It stays on the machine, as before: the operation log is not
  synced.
- The extension also starts when the Timeline view is shown, which is what puts
  its source there before any command has run.

### Fixed

- **Insert Password opens with its character classes ticked.** The second step
  offers five options and declares four of them on: lowercase, uppercase,
  digits and symbols, with "Exclude look-alike characters" off. Every row
  opened unticked, so the classes had to be ticked by hand on each run. They
  now open as declared, and Enter accepts them. The fix is in
  `@kkdev92/vscode-ext-kit` 7.4.0.
- **Transform Selection stays open when Enter is pressed while the filter
  matches nothing.** The picker used to close as if it had been cancelled.
  The fix, also in 7.4.0, applies to every picker that takes one item.

## [0.8.0] - 2026-12-01

### Added

- **Test Selection in Regex Tester**, in the editor context menu, sends the
  primary selection to a new or open tester as its subject. Revealing a match
  selects it in the source file, inside that selection.
- An API for other extensions. Activating `kkdev92.quick-utils` returns
  `listTransforms()` and `transform(id, input)`, which apply a transform to a
  string without touching the editor, the clipboard or History.
- Report State lists how many commands and sidebar views the extension
  registers.

### Changed

- `@kkdev92/vscode-ext-kit` `^7.1.0` → `^7.2.0`. The kit's fixes to Undo
  steps, the cursor, storage writes, tree views and webview replies apply
  here, and its function form of a tree view's `options` is what lets the
  Tools view take its drop handler from the view's provider. The VS Code floor
  stays at 1.138, which is also what the kit requires.

  **The bundle grows by 5,973 bytes (168,973 → 174,946), and the growth is
  accounted for.** Built against both kit versions and compared, kit 7.2.0
  itself adds 558 bytes: the editor's cursor, line count and Undo handling
  (233), the `options` function in module declarations (94), where the
  extension runs and the preflight that checks it (117), the application
  runtime and its container (106) and typed storage (19), less 11 in the
  status bar. The kit code this release starts to use adds 2,855:
  `describePlan` for Report State (3,106) and `checkRelativePath` for Watch
  Files (158), less the `DisposableCollection` the Regex Tester no longer
  uses (443), plus 34 bytes of smaller shifts. This extension's own code
  grows by 2,560 bytes, most of it the Regex Tester's selection subject and
  file following (1,048), History's ordered writes and toolbar key (468, and
  110 for the queue that orders storage writes) and the API (394). Each
  webview script gains the kit's nonce generator (196), which the 7.2.0
  client uses for per-page request IDs: the Regex Tester page grows by 418
  bytes, 131 of them its acknowledged selection subject, and Scratchpad by
  283. The regex worker is byte-for-byte what 0.7.1 shipped. `KIT_VERSION`
  now reads `7.2.0`.
- Watch Files accepts only a glob relative to the workspace, and shows its
  progress as a notification with a Cancel button.
- Clear History appears in the History toolbar only when there is history to
  clear.

### Fixed

- Dragging favourites reorders them. The Tools view had ignored every drop.
- **Remove All Favorites** also clears the checkboxes of the tools it removes.
- A pipeline is one Undo step for all selections. Each stage had become a step
  of its own.
- JSON transforms follow `editor.tabSize` for the document being changed,
  including folder and language overrides.
- Scratchpad inserts at an empty cursor, where it reported that the editor had
  rejected the edit.
- Commands that finish at the same time keep all of their History entries and
  favourite changes.
- The Regex Tester follows a file picked from outside the workspace and a file
  replaced on save, updates a glob subject when its last match is deleted, and
  ignores a refresh that arrives after it has moved to another subject.

## [0.7.1] - 2026-10-24

### Changed

- `@kkdev92/vscode-ext-kit` `^7.0.0` → `^7.1.0`. The `quickUtils.logLevel` floor
  is now applied with the kit's `filterLogger`, and the Regex Tester and the
  presets file find their workspace folder through the kit's `Workspace`
  service. No command, setting or view changed. The VS Code floor stays at
  1.138, which is also what the kit requires.

  **The bundle grows by 1,159 bytes (167,814 → 168,973), and the growth is
  accounted for.** Built against both kit versions and compared: the kit
  adds 1,458 bytes — the `Workspace` service and its VS Code side (627),
  `filterLogger` (475), and in the application runtime the service's
  registration and 7.1.0's fix that stops hosted services already started
  when activation ends early (356). This extension's own code shrinks by
  299 bytes, 330 of them the log filter it had written itself. `KIT_VERSION`
  now reads `7.1.0`. The regex worker and both webview scripts are
  byte-for-byte what 0.7.0 shipped.

## [0.7.0] - 2026-09-18

**Breaking: VS Code 1.138 or later is now required**, up from 1.137, in step with
`@types/vscode` moving to `~1.138.0`. The two have to move together — `vsce`
refuses to package an extension whose `@types/vscode` outruns its
`engines.vscode`, and raising only the types would let code compile against an
API the declared floor does not have.

The floor is inherited: `@kkdev92/vscode-ext-kit` 7.0.0 raised its own
`engines.vscode` to `^1.138.0`, and every extension built on it declares at least
the same. Nothing this extension does changed — no command, setting, view or
behaviour is different from 0.6.x. Installations on an older VS Code keep 0.6.x
and stop receiving updates.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.137.0` to `^1.138.0`, with
  `@types/vscode` at `~1.138.0` to match.
- `@kkdev92/vscode-ext-kit` `^6.1.0` → `^7.0.0`. The only change in that major is
  the VS Code floor; the API it exposes is byte-for-byte what 6.1.0 exposed.

## [0.6.0] - 2026-09-14

**Breaking: VS Code 1.137 or later is now required**, up from 1.136, in step with
`@types/vscode` moving to `~1.137.0`. The two have to move together — `vsce`
refuses to package an extension whose `@types/vscode` outruns its
`engines.vscode`, and raising only the types would let code compile against an
API the declared floor does not have.

The floor is inherited: `@kkdev92/vscode-ext-kit` 6.0.0 raised its own
`engines.vscode` to `^1.137.0`, and every extension built on it declares at least
the same. Nothing this extension does changed — no command, setting, view or
behaviour is different from 0.5.x. Installations on an older VS Code keep 0.5.x
and stop receiving updates.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.136.0` to `^1.137.0`, with
  `@types/vscode` at `~1.137.0` to match.
- `@kkdev92/vscode-ext-kit` `^5.0.0` → `^6.0.0`. The only change in that major is
  the VS Code floor; the API it exposes is byte-for-byte what 5.0.0 exposed.

## [0.5.0] - 2026-09-07

**Breaking: VS Code 1.136 or later is now required**, up from 1.134, in step with
`@types/vscode` moving to `~1.136.0`. The two have to move together — `vsce`
refuses to package an extension whose `@types/vscode` outruns its
`engines.vscode`, and raising only the types would let code compile against an
API the declared floor does not have.

The floor is inherited: `@kkdev92/vscode-ext-kit` 5.0.0 raised its own
`engines.vscode` to `^1.136.0`, and every extension built on it declares at least
the same. Nothing this extension does changed — no command, setting, view or
behaviour is different from 0.4.x. Installations on an older VS Code keep 0.4.x
and stop receiving updates.

### Changed

- **Breaking:** `engines.vscode` raised from `^1.134.0` to `^1.136.0`, with
  `@types/vscode` at `~1.136.0` to match.
- `@kkdev92/vscode-ext-kit` `^4.1.0` → `^5.0.0`. The only change in that major is
  the VS Code floor; the API it exposes is byte-for-byte what 4.1.1 exposed.

- `@kkdev92/vscode-ext-kit` `^4.0.0` → `^4.1.0`, and `EditorSettings` declares
  `contributed: false`. The `editor.tabSize` group has always been a section
  this extension reads and does not own; 4.1.0 lets the declaration say so, and
  the framework's manifest check — now also a command, `vscode-ext-kit manifest`
  — stops asking `package.json` for an `editor.tabSize` entry. Run against this
  extension's bundle, it reports `manifest ok: 47 command(s), 10 setting(s),
  3 view(s) agree`; before the flag it reported that one setting as missing.

  **The bundle grows by 6,415 bytes (348,529 → 354,944), and the growth is
  accounted for.** Built against both kit versions and compared: `KIT_VERSION`
  now reads `4.1.0`, and the rest is framework runtime that 4.1.0 added and
  this extension links — a preflight failure reported as data rather than
  sentences, a shutdown timeout that names the hosted service, operations and
  scopes still holding it, `inspect()` on both scope kinds, and
  `defineExtension` refusing a second activation after `deactivate`. Nothing
  reached through a test or the command line enters the bundle: `describePlan`
  and `diffManifest` are absent from it, as they should be. The 4.0.1 fix rides
  along as well — the tree-view adapter no longer disposes a module-declared
  provider twice on deactivation, which this extension's view was subject to.

- `@kkdev92/vscode-ext-kit` `^3.0.0` → `^4.0.0`. The framework raised its own
  `engines.vscode` to `^1.134.0`, which this extension already declares, so the
  two now agree instead of the extension quietly requiring more than the library
  it is built on.

  **One byte of the bundle changes, and it is meant to.** Built both ways and
  compared: the esbuild output differs in exactly one byte out of 348,529 —
  `KIT_VERSION` in `src/core/build.ts`, which the build inlines so the state
  report can name the kit a bundle was actually compiled against rather than
  the semver range. It now correctly reports `4.0.0`. Nothing else moves: the
  published 3.0.0 and 4.0.0 packages differ only in
  `testing/fakes/fake-filewatcher`, which reaches callers through the
  `./testing` subpath and never enters a bundle, and all 105 `.d.ts` are
  identical.

### Fixed

- **The Marketplace version badge could render as a broken image.** The host
  serving it, `vsmarketplacebadges.dev`, returns HTTP 500 intermittently. The
  badge now comes from `badgen.net` and reports the same version.

## [0.4.0] - 2026-08-29

### Changed

- **Breaking: VS Code 1.134 or later is now required**, up from 1.125, in step
  with `@types/vscode` moving to `~1.134.0`. The two have to move together —
  `vsce` refuses to package an extension whose `@types/vscode` is newer than its
  `engines.vscode`, which is what the grouped dependency update ran into:
  `@types/vscode ~1.134.0 greater than engines.vscode ^1.125.0`. The rule is
  right, because types above the floor let code compile against an API the
  declared minimum does not have.

  DefinitelyTyped had been stuck at 1.125.0 for months against a stable line
  already past 1.131; it has now caught up to 1.134.0, one release behind the
  current 1.135.

- **Building this extension now needs Node.js 24** (`engines.node` `>=22.12.0`
  → `>=24.0.0`, `@types/node` 22 → 24). This is a contributor requirement, not a
  user one — VS Code supplies the Node that runs the extension.

- `@kkdev92/vscode-ext-kit` moved from `^3.0.0-alpha.1` to the released `^3.0.0`.
  0.3.0 shipped against an alpha; this is the same framework, out of prerelease.

- Dev dependencies: `vitest` and `@vitest/coverage-v8` 4.1.10 → 4.1.11, `eslint`
  10.8.0 → 10.9.1, `typescript-eslint` 8.65.0 → 8.68.0. `lint` also fails on
  warnings now, so a warning cannot accumulate unnoticed.

- `CONTRIBUTING.md` said Node.js ≥ 22.12 while `engines.node` and CI both
  require 24, and cited the floor of `@kkdev92/vscode-ext-kit` 2.0 when the
  dependency has been `^3.0.0` for some time. Both corrected.

### Fixed

- **`quickUtils.logLevel` now does something.** It was declared, described in
  both language files, documented and offered in the settings editor — and no
  code read it, so setting it changed nothing. It is a *floor*: VS Code owns a
  `LogOutputChannel`'s level, per channel, in the Output panel, so this can make
  the log quieter but cannot turn on output VS Code is already dropping. Use
  **Developer: Set Log Level** for that. The level is read per entry, so a
  change applies immediately rather than after a reload.

## [0.3.0] - 2026-08-08

Three new features, and a rebuild on `@kkdev92/vscode-ext-kit` 3.x underneath
them. Every existing command works the way it did — the rewrite is in how the
extension starts, not in what it does.

### Added

- **Workspace snippets.** A `.quick-utils.json` at the workspace root holds
  named snippets — the licence header, the `docker run` line, the bug report
  template — and **Insert Snippet** puts one at the cursor. The file travels
  with a clone, so it belongs to the project rather than to whoever typed it,
  and editing it takes effect without a reload. **Reload Snippets** is there for
  when you want to be told what it made of the file, including which entries it
  could not read. A malformed file keeps the last version that parsed, so a
  stray comma costs you nothing.
- **Decode on hover.** Base64, hex and unix timestamps are shown by pointing at
  them. The same three readings the commands give, without replacing anything —
  most of the time you only want to see the value. Only tokens shaped like one
  of the three get a hover; a long identifier does not.
- **Watch files.** Point it at a glob and it reports what changes underneath —
  created, changed, deleted — batched so that a build writing forty files is one
  report rather than forty.

### Changed

- **Four settings are now declared as integers** rather than numbers:
  `historySize`, `historyPageSize`, `passwordLength` and `regexTimeoutMs`. They
  only ever accepted whole values; settings-editor validation now says so before
  you save rather than after.
- **The untrusted-workspace description is more specific.** It always said the
  extension reads no workspace file unless you pick one, and now it names the
  snippet file as the thing an untrusted window is not read for at all.

### Fixed

- **A decoded hover cannot break out of its code block.** A value that decoded
  to a closing fence let the rest of it render as markdown — links included.
  The block is now fenced so that its contents cannot close it.
- **The snippet file is not read in untrusted workspaces.** It was read at
  startup like any other, which is not what this extension promises about a
  window you have declined to trust.

## [0.2.0] - 2026-08-01

A rewrite. Every command was reimplemented on `@kkdev92/vscode-ext-kit` 2.1,
which is not backwards compatible with the 0.x line this extension previously
used, and the feature set was reworked around a single grouped transform picker.

### Changed

- **The minimum supported VS Code version is now 1.125** (from 1.96).
  `@kkdev92/vscode-ext-kit` 2.0 raised its own `engines.vscode` to `^1.125.0` so
  that the APIs added since 1.96 are usable without feature detection, and that
  requirement cascades here. Installations older than 1.125 keep working on
  0.1.0; they simply stop receiving updates.
- **One prompt instead of nineteen commands.** `Quick Utils: Transform
  Selection…` (`Ctrl+Alt+T`) lists every transform, grouped and filterable, with
  `Ctrl+Alt+Shift+T` to repeat the last one. The eight case styles and the common
  encoders keep commands of their own for key bindings.
- **Transforms no longer half-apply.** Outputs are computed for every selection
  before any edit is made, so a decoder that rejects its input reports the
  problem with the document untouched.
- **Decoders reject malformed input** instead of returning something
  plausible-looking. Base64 and hex decoding check the alphabet, the length, and
  that the resulting bytes are valid UTF-8 — previously, decoding prose as Base64
  "succeeded" and replaced the selection with garbage.
- **Line operations preserve the file's line endings and trailing newline.**
  Sorting a CRLF file no longer rewrites it as LF.
- **Word counts use Unicode segmentation** (`Intl.Segmenter`) rather than
  splitting on whitespace, so Japanese and Chinese text is counted as words
  rather than as one.
- **Settings are validated on read.** A hand-edited or stale value falls back to
  its declared default and is reported in the output channel.
- **The output channel is a native `LogOutputChannel`**, so timestamps, level
  colours, the Output panel's level dropdown and `Developer: Set Log Level` all
  work. `quickUtils.logLevel` now applies *on top of* the panel's own level
  selector.

### Added

- `CONSTANT_CASE` and `Title Case`; HTML entity, hexadecimal and JSON-string
  codecs; URL-safe Base64.
- Line operations: sort ascending / descending / numeric, remove duplicates,
  reverse, trim trailing whitespace, remove blank lines.
- **Sort JSON Keys**, recursively and locale-independently.
- **Insert UUID (v7)** — RFC 9562 time-ordered ids, so they sort by creation
  order.
- **Insert Password…**, with selectable character classes, a guaranteed
  character from each, and an option to exclude look-alike characters. Generated
  passwords are never recorded in history.
- **Convert Unix Timestamp…**, reading seconds or milliseconds.
- **Hash Selection…** (SHA-256/384/512, SHA-1, MD5) and **HMAC Selection…**
  against secrets held in the OS keychain, managed by **Manage Secrets…**.
  Choosing MD5 or SHA-1 warns once, with a "don't ask again" option.
- **Replace by Pattern…** — regex search and replace over the document or the
  selection, with `$1` / `$<name>` / `$&` expansion, a preview of the first few
  replacements, and one undo step for the whole set.
- **A regex tester that cannot hang the editor.** Patterns are evaluated in a
  worker thread with a time budget; a catastrophically backtracking pattern is
  abandoned and the worker replaced. The panel highlights matches, lists capture
  groups, can take its subject from the editor or from a file (re-read when that
  file changes), and reveals a match in the editor when clicked.
- **Both webview page scripts are TypeScript**, typed against the same RPC
  schemas as the extension host and bundled with the kit's `webview-client` —
  so a request one side sends and the other does not answer fails to compile
  instead of timing out at runtime.
- **Selection statistics** in the status bar and a full breakdown via **Inspect
  Selection** — characters, graphemes, words, lines, UTF-8 bytes and the offset
  range.
- **A JSON validity indicator** in the language status area for JSON and JSONC
  files.
- **Favorites in the Tools view** — tick a checkbox to pin a tool, drag to
  reorder. Stored per workspace.
- **History** with paging, hover for the produced value, and per-row actions to
  copy it or apply the same operation again. Capped by `quickUtils.historySize`,
  not synced.
- **Run Transform Pipeline…** — tick several transforms and run them in
  sequence. Each stage is applied against what the previous one left behind, and
  the whole run collapses into one undo step. Validated up front, so a stage that
  rejects its input leaves the document untouched.
- **Extract Matches from Selection…** — replaces the selection with the matches
  found inside it, extracting the capture group when the pattern declares exactly
  one.
- **A Scratchpad view** in the sidebar: convert text without pasting it into a
  document first, then copy it, insert it at the cursor, or feed it back in to
  chain another transform.
- **Transform Clipboard…**, applying any transform to the clipboard instead of
  the document.
- **HMAC key encodings.** `quickUtils.hmacKeyEncoding` decides whether a stored
  secret is read as text, hex or Base64 — a 64-character hex secret is a 32-byte
  key, and reading it as text produces a signature that silently never matches.
  Values are validated against the encoding as they are typed.
- **HMAC with Default Key** and **Set Default Signing Key…**, for the common case
  of one webhook secret used over and over.
- **Manage Secrets…** is now one list with an inline delete button per row and an
  add button in the title bar, reopening after each change.
- **A glob subject for the Regex Tester** — gather every file matching a pattern
  into one subject, re-read as they change.
- **Report State**, opening a Markdown summary of settings, their sources, and
  what the extension has stored — for attaching to bug reports. It lists secret
  names, never values. Numbers and dates in it are formatted in a fixed locale so
  two reports can be compared directly.
- **Collect Diagnostics to Output** and **Log Document Details**, writing to a
  dedicated plain output channel that the Output panel's level selector does not
  filter — so "send me the logs" returns all of them.
- Japanese localisation of every UI string and every manifest string.

### Removed

- **The API key and HTTP client.** `quickUtils.setApiKey` and the request helper
  behind it had no caller, no configured endpoint, and no reason to exist in an
  offline text utility. Any key stored by 0.1.0 under `quickUtils.apiKey` is
  ignored; remove it with **Manage Secrets…** if you want it gone from the
  keychain.
- `quickUtils.autoRetry`, which only configured the removed HTTP client.
- `quickUtils.dateFormat` (single string) in favour of `quickUtils.datePatterns`
  (a list offered by the picker).

### Fixed

- **A cancelled or timed-out regex request no longer produces an unhandled
  promise rejection** when its worker is terminated.
- `&nbsp;` now unescapes to U+00A0 rather than a plain space.
- Base64 decoding accepts unpadded input, which several encoders produce, while
  still rejecting a length that cannot encode a whole byte.
- Date patterns support `[literal]` escaping, so `[Date:] YYYY` no longer turns
  the letters of "Date" into tokens.

### Migration from 0.1.0

- Stored history is migrated: entries whose operation still exists are kept with
  their new ids, and the rest are dropped.
- Keybindings changed. `Ctrl+Shift+T` (which collided with VS Code's *Reopen
  Closed Editor*) is now `Ctrl+Alt+T`.
- Several command ids changed to match their new grouping — for example
  `quickUtils.toUpperCase` is now `quickUtils.upperCase`, and
  `quickUtils.formatJson` is now `quickUtils.jsonFormat`. Custom keybindings
  referencing the old ids need updating.

## [0.1.0] - 2026-02-07

First release.

### Added

- Text transforms (case conversion, Base64, URL encoding), JSON formatting, UUID
  and Lorem Ipsum generation, a date-insertion wizard and a regex tester
  webview.
- Tools and History views in the activity bar.
- Localised UI (English, Japanese).

[Unreleased]: https://github.com/kkdev92/quick-utils/compare/v0.11.2...HEAD
[0.11.2]: https://github.com/kkdev92/quick-utils/compare/v0.11.1...v0.11.2
[0.11.1]: https://github.com/kkdev92/quick-utils/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/kkdev92/quick-utils/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/kkdev92/quick-utils/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/kkdev92/quick-utils/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/kkdev92/quick-utils/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/kkdev92/quick-utils/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/kkdev92/quick-utils/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/kkdev92/quick-utils/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/kkdev92/quick-utils/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/kkdev92/quick-utils/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/kkdev92/quick-utils/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kkdev92/quick-utils/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kkdev92/quick-utils/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kkdev92/quick-utils/releases/tag/v0.1.0
