# Transform selections and save recipes

[Quick Utils](../README.md) · [All guides](README.md)

Try the [sample document](../sample.md). To edit multiple fields, select each field separately before opening the transform picker.

**Check the scope before running a transform.** With no selection, JSON and
line operations act on the entire document. Case and encoding transforms
try the word under the cursor, then the current nonblank line. A pipeline
uses its first step to determine the initial scope.

## Transforms

| Group | Operations |
| --- | --- |
| **Change Case** | `UPPER CASE`, `lower case`, `camelCase`, `PascalCase`, `snake_case`, `kebab-case`, `CONSTANT_CASE`, `Title Case` |
| **Encode / Decode** | Base64 (standard and URL-safe), URL, HTML entities, hexadecimal, JSON string escaping |
| **Lines** | Sort (A→Z, Z→A, numeric), remove duplicates, reverse, trim trailing whitespace, remove blank lines |
| **JSON** | Format, minify, sort keys recursively |

A case style that joins words converts each line on its own, so a list of names
stays a list. The JSON operations keep every number, key and value as it is
written, also a key that is there twice. A line break at the end of the text
stays there, unless you encode the text.

The eight case styles and the common encoders also have commands of their own,
so they can be bound to keys. **Quick Utils: Transform Clipboard…** applies any
transform to the clipboard instead of the document, and **Run Transform
Pipeline…** applies checked steps in the order shown in the picker. One Undo
restores the selection. Use a recipe to control the order yourself.

## Transform Recipes

Select some text and run **Quick Utils: Transform Recipes…**. Choose
**New recipe…**, then **Add step…** for each transform. For example, add
Base64 Encode and then URL Encode to produce a URL-safe parameter. Pick a
numbered step to move it, duplicate it, disable it or remove it.

**Save recipe…** stores a name and up to 24 ordered transform IDs with
their enabled flags in this workspace. The recipe stores no input or
output text. To use it, reopen the command, choose the name and select
**Preview and apply…**. The preview shows the first selection after each
enabled step, up to 100 characters per step. Applying runs the same steps
on all non-empty selections in a single edit. One Undo restores them all.
If a transform fails, the command leaves all selections untouched.
To limit growth from repeated encodings, recipes stop if the input or
the result of any step exceeds 4,194,304 UTF-16 code units across all selections.
As with pipelines, **Apply Last Transform Again** repeats only the last enabled step.

The transform picker, pipelines and pattern commands check for document
or selection changes before editing. Transform Clipboard reads the text
again before writing. If the target has changed, run the command again
with the new input.
