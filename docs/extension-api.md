# Call Quick Utils from another extension

[Quick Utils](../README.md) · [All guides](README.md)

## Extension API

To convert text inside a VS Code extension, activate `kkdev92.quick-utils`
and call the API it returns. This example treats Quick Utils as an optional
extension. Call `convertFieldName()` from an asynchronous command handler.

```ts
import * as vscode from 'vscode';

interface QuickUtilsApi {
  listTransforms(): readonly string[];
  transform(id: string, input: string): string;
}

export async function convertFieldName(): Promise<string | undefined> {
  const extension = vscode.extensions.getExtension<QuickUtilsApi>('kkdev92.quick-utils');
  if (!extension) return undefined;

  const api = await extension.activate();
  const id = 'case.camel';
  if (!api.listTransforms().includes(id)) return undefined;

  return api.transform(id, 'total price'); // totalPrice
}
```

After activation, `transform` returns synchronously. It takes a string and
leaves the editor, clipboard and operation history untouched. Use
`listTransforms()` to discover the available IDs.
An unknown ID throws an error with code `UNKNOWN_TRANSFORM`, and non-string
arguments throw `INVALID_TRANSFORM_ARGUMENTS`. Conversions such as JSON parsing
and Base64 decoding also throw for malformed input.
