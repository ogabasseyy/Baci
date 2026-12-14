export function catalogColorKey(value: unknown) {
  return typeof value === 'string'
    ? value
        .trim()
        .replace(/^["']+|["']+$/g, '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
    : '';
}
