export function archivePartKey(key: string, part: number) {
  return `${key}.parts/${part}.ndjson`;
}
