# Configure and troubleshoot Quick Utils

[Quick Utils](../README.md) · [All guides](README.md)

Search for `quickUtils` in VS Code Settings. Check the history limit before transforming sensitive text.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `quickUtils.logLevel` | `info` | Log level for the *Quick Utils* output channel |
| `quickUtils.datePatterns` | 8 patterns | Patterns offered by **Insert Date / Time** |
| `quickUtils.jsonIndent` | `editor` | JSON indentation. `editor` follows `editor.tabSize`, including folder and language overrides for the document being transformed |
| `quickUtils.historySize` | `100` | Operations kept in History. `0` records nothing |
| `quickUtils.historyPageSize` | `50` | Rows shown before a "Load more…" entry |
| `quickUtils.hashAlgorithm` | `sha256` | Algorithm preselected in the digest picker |
| `quickUtils.hmacKeyEncoding` | `utf8` | How a stored signing secret is read into key bytes |
| `quickUtils.passwordLength` | `20` | Length proposed by **Insert Password** |
| `quickUtils.regexTimeoutMs` | `2000` | How long a pattern may run before it is abandoned |
| `quickUtils.showStatusBar` | `true` | Show selection statistics in the status bar |

Every setting is validated on read: a hand-edited or stale value falls back to
the default and is reported in the output channel rather than reaching the
operation.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| “Select some text first” | Focus the editor that contains the selection and run the command again. |
| Invalid input | Check the expected encoding. Base64 and hex decoders also require valid UTF-8 after decoding. |
| A regex times out | Try a shorter subject and simplify overlapping repetitions before raising `quickUtils.regexTimeoutMs`. |
| Date labels change | Wrap literal words in brackets, as in `[Date:] YYYY`. |
| An HMAC differs from the expected value | Check whether the key was supplied as text, hex or Base64. Match `quickUtils.hmacKeyEncoding` to that representation. |

### Report a problem

Run **Quick Utils: Report State (for bug reports)**. The report includes
environment details, setting values and sources, the last recorded operation
and a count of stored secrets when available. Review and redact the report
before sharing relevant sections. [Follow the reporting guide](../PROJECT_GUIDE.md#reporting-a-problem).

**Quick Utils: Collect Diagnostics to Output** also copies the report to the
clipboard, replacing its contents.

## Platform Requirements

- VS Code 1.146 or later
- Windows, macOS or Linux, on x64 or ARM64

CI runs tests on x64. If your installation stops receiving updates, check
the minimum VS Code version and [release history](../CHANGELOG.md).
