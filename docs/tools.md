# Use the sidebar and text tools

[Quick Utils](../README.md) · [All guides](README.md)

Choose **Quick Utils** in the Activity Bar for Scratchpad, Tools and History.
For commands such as **Open Regex Tester**, use the Command Palette.

## Scratchpad

Expand **Scratchpad**, choose **URL Encode** and type `a b` in **Input**.
The output is `a%20b`. Use **Copy** to copy it, **Output → Input** to reuse
it or **Insert at cursor** to write it to the active document. Insertion
replaces the primary selection if there is one.

![Converting example text in the sidebar scratchpad](../images/scratchpad.png)

## Generators

| Command | Result |
| --- | --- |
| **Insert UUID (v4)** | A new random UUID at each cursor |
| **Insert UUID (v7, time-ordered)** | A UUID with a timestamp prefix. IDs generated in the same millisecond may sort in either order |
| **Insert Password…** | A password of the chosen length using each enabled character class. Quick Utils omits it from History |
| **Insert Lorem Ipsum…** | 1–10 paragraphs of placeholder text |
| **Insert Date / Time…** | A date or time in your chosen format or your editor’s locale |
| **Convert Unix Timestamp…** | Local and ISO 8601 representations of a timestamp in seconds or milliseconds, with an option to replace the selection |

## Hashing

**Hash Selection…** replaces each selection with its digest. With nothing
selected, a notification shows the digest of the whole document. Choose **Copy**
to put it on the clipboard.
**HMAC Selection…** uses a key you store with **Manage Secrets…** through
VS Code `SecretStorage`. [Check the key encoding](settings.md#configuration)
when working with hex or Base64.

MD5 and SHA-1 are available for legacy checksums. The first use prompts
for confirmation and offers an option to skip future prompts.

## Decode on hover

Hover over a Unix timestamp, or over text that is encoded as Base64 or
hexadecimal, to read what it stands for. The hover appears only where the text
looks encoded, such as Base64 with padding or with digits in it, and at least
eight hexadecimal digits.

## Workspace snippets

In a trusted workspace, place a `.quick-utils.json` file in the first
workspace folder. For example, save this file to share a sample label.

```json
{
  "snippets": [
    { "name": "Order label", "body": "Order #104" }
  ]
}
```

Run **Quick Utils: Insert Workspace Snippet…** and choose **Order label**.
The text is inserted literally. The extension watches the file for changes.
Use **Quick Utils: Reload Workspace Snippets** to reload it manually.
Restricted Mode skips this file.

## Replace by Pattern

Run **Quick Utils: Replace by Pattern…** and enter a regular expression,
flags and replacement text. You can use `$1`, `$<name>` and `$&` in the
replacement. Review the preview before applying the changes. If you select
text first, replacements stay inside the selection. One Undo restores the text.

A line break is one `\n` to the pattern, also in a file with Windows line
endings. A pattern that contains `\r` sees the line endings of the file as
they are. This applies to **Extract Matches** too.

## Extract Matches

**Quick Utils: Extract Matches from Selection…** replaces the selection
with a list of matches, one per line. If the pattern has exactly one
capture group, it extracts that group. For example, `href="([^"]+)"`
extracts just the URL.

## Regex Tester

1. Run **Quick Utils: Open Regex Tester** to open a panel beside the editor.
2. Enter `ORD-(\d+)` in **Pattern** without surrounding slashes.
   Set **Flags** to `g` and **Subject text** to `ORD-104 ORD-207`.
3. Check the two highlighted matches. The first capture group contains `104`
   and `207` respectively.

To jump to a match in a saved file, select some text there and choose
**Quick Utils → Test Selection in Regex Tester** from the editor’s context
menu. Click a result to select its source text. A subject that you typed or
edited has no source file to jump to.

**From editor** uses the primary selection or the full document if it
is empty. **From file…** and **From glob…** load and watch file contents.
A glob combines up to 50 files, excluding `node_modules`. A combined
subject has no single source for navigation.

![The regex tester matching two order numbers in sample text](../images/regex-tester.png)

## Sidebar

In **Tools**, select a checkbox to add an item to **Favorites**, then drag
items to reorder them. Favorites belong to this workspace.

**History** shows recent operations. Use **Apply Again** on a transform
or **Copy Output** when a result is available. A saved file’s **Timeline**
shows entries from that same log, matched by URI. The Timeline filter lets
you hide Quick Utils entries without deleting them.
[Review storage and clearing options](behavior.md#what-gets-saved).

## Agents Window

In the VS Code Agents window, the active session determines which
folder supplies `.quick-utils.json`. Sessions share the same workspace
for saved recipes.

Use a regular editor window for the sidebar views, Timeline and status
bar statistics. In the Agents window, VS Code 1.150 or later can show
completion messages such as **Copied** and **Clipboard transformed**.
