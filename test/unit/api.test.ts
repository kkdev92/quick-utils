import { describe, expect, it } from 'vitest';

import { createQuickUtilsApi } from '../../src/core/api';
import { createTransformRegistry } from '../../src/core/transforms';

const registry = createTransformRegistry({ jsonIndent: () => 2, locale: () => 'en' });
const api = createQuickUtilsApi(registry);

describe('Quick Utils extension API', () => {
  it('lists every registry ID in display order', () => {
    expect(api.listTransforms()).toEqual(registry.all.map(({ id }) => id));
    expect(Object.isFrozen(api.listTransforms())).toBe(true);
  });

  it('uses the configured registry and propagates conversion errors', () => {
    expect(api.transform('json.format', '{"value":1}')).toBe('{\n  "value": 1\n}');
    expect(() => api.transform('codec.hexDecode', 'zz')).toThrow(/hexadecimal/);
  });

  it('rejects unknown IDs and non-string arguments from JavaScript callers', () => {
    expect(() => api.transform('missing', '')).toThrow(
      expect.objectContaining({ kind: 'validation', code: 'UNKNOWN_TRANSFORM' })
    );
    const error = expect.objectContaining({ kind: 'validation', code: 'INVALID_TRANSFORM_ARGUMENTS' });
    expect(() => Reflect.apply(api.transform, undefined, [42, 'hello'])).toThrow(error);
    expect(() => Reflect.apply(api.transform, undefined, ['case.upper'])).toThrow(error);
  });
});
