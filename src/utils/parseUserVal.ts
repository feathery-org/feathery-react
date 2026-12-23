import { dataURLToFile, isBase64Image } from './image';
import { normalizeKnownAsciiValues } from './init';
import type { FeatheryFieldTypes } from './init';

export function parseUserVal(
  userVal: FeatheryFieldTypes,
  key: string,
  formKey?: string
) {
  let val: FeatheryFieldTypes | File = normalizeKnownAsciiValues(
    {
      [key]: userVal
    },
    formKey
  )[key];
  if (isBase64Image(val)) val = dataURLToFile(val, `${key}.png`);
  // If the value is a file type, convert the file or files (if repeated) to Promises
  return val instanceof File ? Promise.resolve(val) : val;
}
