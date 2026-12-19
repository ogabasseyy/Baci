import {
  COMPARE_DELIMITER,
  COMPARE_ESCAPE_PREFIX,
} from '@/config/compare-slug';

function shouldEscapeCompareKey(key: string) {
  return (
    key.includes(COMPARE_DELIMITER) || key.startsWith(COMPARE_ESCAPE_PREFIX)
  );
}

export function encodeCompareKey(key: string) {
  if (!shouldEscapeCompareKey(key)) {
    return key;
  }

  const bytes = new TextEncoder().encode(key);
  const encodedBytes = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

  return `${COMPARE_ESCAPE_PREFIX}${encodedBytes}`;
}
