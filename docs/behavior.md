# Local processing and limits

[Quick Utils](../README.md) · [All guides](README.md)

## Security and Privacy

Quick Utils makes no network requests and collects no telemetry. Its packaged
extension and regex worker are checked for imports of common Node.js network
modules. In a remote window, consider where the extension host runs when
deciding which text to process.

### What gets saved

| Data | Where it goes |
| --- | --- |
| Operation history | VS Code global extension state, shared across workspaces on the same host and excluded from Settings Sync |
| Favorites, saved recipes and the last transform ID | Workspace state. Recipes contain the name, step IDs and enabled flags |
| HMAC keys | VS Code `SecretStorage`. The state report shows a count when available |
| Generated passwords | Inserted into the editor. Quick Utils leaves them out of History |

A history entry records the operation and time. When a document has a
location, the entry can include its full URI so the Timeline can find it.
Some commands also retain short results such as a single UUID, date or
digest, up to 256 UTF-16 code units. Ordinary selection transforms record
the operation without the converted text.

Set `quickUtils.historySize` to `0` to stop adding entries. This keeps
existing entries. **Quick Utils: Clear History** deletes the operation log
across workspaces and clears the Quick Utils Timeline rows. Your editor,
clipboard and other tools may keep separate copies.

### Workspace access

Quick Utils supports untrusted and virtual workspaces. In a trusted
workspace, it loads [shared snippets](tools.md#workspace-snippets) from
`.quick-utils.json` in the first workspace folder and checks for changes.
Restricted Mode skips that file. The Regex Tester can read files you pick
or files matched by a glob you enter. The extension host handles those reads.

For the threat model and private reports, see the
[project guide](../PROJECT_GUIDE.md#security-and-private-reports).

## Known Limitations

- **Case conversion** uses default Unicode mappings. For example, uppercasing
  `i` produces `I` even in a Turkish locale.
- **Date patterns** interpret token letters inside ordinary words.
  Use `[Date:] YYYY` to keep the label intact.
- **Regex Tester** collects up to 500 matches per run and indicates truncation.
- **Word counts** can depend on the display language, particularly for
  Chinese, Japanese and Thai.
- **Transforms** edit one active document at a time. The Regex Tester can
  search several files, but a transform cannot rewrite all of them at once.
- **Timeline** looks up operations by URI. Moving or renaming a file leaves
  older entries associated with its previous location.

## How It Works

Quick Utils calculates each selection’s result before making a single
edit. If a conversion fails, every selection stays unchanged. An Undo
reverses the whole edit.

The Regex Tester sends the pattern, flags and subject to the extension
host. It validates the request and runs the pattern in a worker thread.
When a run exceeds `quickUtils.regexTimeoutMs`, the host terminates the
worker and uses a fresh one for the next request. The default is 2,000 ms.
The VSIX verification script tests matching and worker termination.
