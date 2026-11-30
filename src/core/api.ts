import { validationError } from '@kkdev92/vscode-ext-kit';

import type { TransformRegistry } from './transforms';

/** The API returned by activating kkdev92.quick-utils. */
export interface QuickUtilsApi {
  listTransforms(): readonly string[];
  transform(id: string, input: string): string;
}

export function createQuickUtilsApi(registry: TransformRegistry): QuickUtilsApi {
  const ids = Object.freeze(registry.all.map(({ id }) => id));
  return {
    listTransforms: () => ids,
    transform(id, input): string {
      if (typeof id !== 'string' || typeof input !== 'string') {
        throw validationError({
          code: 'INVALID_TRANSFORM_ARGUMENTS',
          message: 'Pass a transform ID and input text as strings.',
        });
      }

      const descriptor = registry.get(id);
      if (descriptor === undefined) {
        throw validationError({
          code: 'UNKNOWN_TRANSFORM',
          message: 'Choose a transform ID returned by listTransforms().',
        });
      }
      return descriptor.apply(input);
    },
  };
}
