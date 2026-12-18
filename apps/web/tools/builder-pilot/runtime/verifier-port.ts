export function isValidPort(port: number) {
  return Number.isSafeInteger(port) && port > 0 && port <= 65535;
}
