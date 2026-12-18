export function isNativeBnplWebView(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(
      (window as Window & { ReactNativeWebView?: unknown }).ReactNativeWebView
    )
  );
}
