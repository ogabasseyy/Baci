// The verified US $10 receipt contains a 12-character code followed by the
// supplier's SN marker. Require the complete shape, including the marker.
export function parsePetrockPlayStationVoucher(replay: string) {
  return /^([A-Z0-9]{12})\r?\n[ \t]*SN$/.exec(replay.trim())?.[1];
}
