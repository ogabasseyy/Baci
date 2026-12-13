export function safelyControlPlaylist(control: () => void) {
  try {
    control();
  } catch {
    // Expo Audio can release the native shared object before React cleanup.
  }
}
