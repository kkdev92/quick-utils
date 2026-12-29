# Quick Utils

<a name="features"></a><a name="why-quick-utils"></a>

**Select text, press Ctrl+Alt+T and choose a transformation.**

Format JSON, change field names or clean up a list in VS Code. Quick Utils
processes the text locally and works across multiple selections.

[![VS Code Marketplace](https://badgen.net/vs-marketplace/v/kkdev92.quick-utils)](https://marketplace.visualstudio.com/items?itemName=kkdev92.quick-utils)
[![CI](https://github.com/kkdev92/quick-utils/actions/workflows/ci.yml/badge.svg)](https://github.com/kkdev92/quick-utils/actions/workflows/ci.yml)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14050/badge)](https://www.bestpractices.dev/projects/14050)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

<a name="install-from-vs-code-marketplace-recommended"></a><a name="table-of-contents"></a><a name="platform-requirements"></a>

[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=kkdev92.quick-utils) · [Sample text](sample.md) · [All guides](docs/README.md)

<a name="installation"></a>
<a name="transforms"></a>

## Quick Start

Install Quick Utils in VS Code 1.146 or later. Select `user_id` and run
**Quick Utils: Transform Selection…**. Type `camelCase` and press Enter.
The selection becomes `userId`.

Use Ctrl+Alt+T (Cmd+Alt+T on macOS) to open the picker.
Use Ctrl+Alt+Shift+T (Cmd+Alt+Shift+T on macOS) to repeat the last transform
on another selection. To change several names at once, select each name
separately. One Undo restores them all.

![Three selected field names change to camelCase in one edit](images/multiple-selections.gif)

| Select | Choose | Result |
| --- | --- | --- |
| `order_total` | camelCase | `orderTotal` |
| `customerId` | snake_case | `customer_id` |
| `Hello` | Base64 Encode | `SGVsbG8=` |
| `a b` | URL Encode | `a%20b` |

<a name="usage"></a>

## Format part of a file

**Check the selection first.** If nothing is selected, JSON and line transforms
use the whole document. Case and encoding transforms use the word under the
cursor, falling back to the current nonblank line if no word is found.

Select just `{"orderId":104,"items":[{"sku":"A","qty":2}]}` in a longer note.
Choose **Format JSON** in the picker. Only the selected object expands.
Invalid JSON leaves the document unchanged.

![Formatting a selected JSON object without changing the surrounding text](images/format-json.gif)

<a name="transform-recipes"></a>

## Save a sequence of edits

1. Run **Quick Utils: Transform Recipes…** and choose **New recipe…**.
2. Use **Add step…** twice. Choose **Remove Duplicate Lines** first and
   **Sort Lines (A→Z)** second. Choose **Save recipe…** and name it `Clean list`.
3. Select three lines containing `pear`, `apple` and `pear`. Reopen the command,
   select `Clean list`, then **Preview and apply…**. Choose **Apply** to leave
   just `apple` and `pear` on separate lines.

![Previewing and applying a saved recipe that removes duplicates and sorts lines](images/transform-recipe.gif)

Recipes save the steps in your workspace. **Apply Last Transform Again**
repeats only the last enabled step. [Learn about recipes and pipelines](docs/transforms.md).

<a name="sidebar"></a>
<a name="regex-tester"></a>
<a name="generators"></a><a name="hashing"></a><a name="agents-window"></a>
<a name="replace-by-pattern"></a><a name="extract-matches"></a>

## More tools

- [Scratchpad](docs/tools.md#scratchpad) converts text without editing a document.
- [Regex Tester](docs/tools.md#regex-tester) opens beside the editor and shows capture groups.
- [History](docs/tools.md#sidebar) lets you repeat an operation or copy a result.

[Generators](docs/tools.md#generators) · [Hashing](docs/tools.md#hashing) · [Replace by pattern](docs/tools.md#replace-by-pattern) · [Extract matches](docs/tools.md#extract-matches) · [Agents window](docs/tools.md#agents-window)

<a name="security-and-privacy"></a>
<a name="configuration"></a>
<a name="how-it-works"></a>

## Local history

Quick Utils makes no network requests. History keeps up to 100 operations
by default. It can include full file URIs and short outputs such as UUIDs.
To stop recording, add this setting. Run **Quick Utils: Clear History**
separately to remove existing entries across workspaces.

```json
{
  "quickUtils.historySize": 0
}
```

In trusted workspaces, Quick Utils automatically reads
[shared snippets](docs/tools.md#workspace-snippets) from `.quick-utils.json`
in the first workspace folder.

<a name="extension-api"></a>
<a name="known-limitations"></a>
<a name="troubleshooting"></a>

[Settings](docs/settings.md) · [Privacy and limits](docs/behavior.md) · [Troubleshooting](docs/settings.md#troubleshooting) · [Extension API](docs/extension-api.md)

<a name="contributing"></a>
<a name="support--maintenance-policy"></a><a name="build-from-source-for-contributors"></a>

## Help and contributions

Read the [project guide](PROJECT_GUIDE.md) before opening an issue or working on a change.
It covers [bug reports](PROJECT_GUIDE.md#reporting-a-problem), [development](PROJECT_GUIDE.md#development-instructions) and [verification](PROJECT_GUIDE.md#verifying-a-change).
Report vulnerabilities [privately](SECURITY.md).

[Changes](CHANGELOG.md) · [Contributing](https://github.com/kkdev92/.github/blob/main/CONTRIBUTING.md) · [Best-effort support](https://github.com/kkdev92/.github/blob/main/SUPPORT.md)

<a name="acknowledgments"></a>

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Built with [VS Code Ext Kit](https://github.com/kkdev92/vscode-ext-kit).
Language-aware comparisons and word boundaries use ICU through JavaScript's `Intl` APIs.
