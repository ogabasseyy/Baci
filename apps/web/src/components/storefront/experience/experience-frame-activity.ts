// Three open tabs use at most 36 periodic checks/minute of the shared 50.
// Expiry stays on the host tick and individual effects still require admission.
const PREVIEW_CHECK_INTERVAL_MS = 5_000;

export function createFrameActivity(deps: {
  host: boolean;
  hostActive: () => boolean;
  isActive: () => Promise<boolean>;
  expiresAt: number;
  onInactive: () => void;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  let nextPreviewCheck = 0;
  let initialBinding = deps.host && !deps.hostActive();
  let bindingCheckStarted = false;
  const bindingDeadline = now() + 10_000;
  const checkAdmission = () => {
    void Promise.resolve()
      .then(deps.isActive)
      .then((valid) => {
        if (!valid) deps.onInactive();
      })
      .catch(deps.onInactive);
  };

  return () => {
    if (!deps.host) {
      const current = now();
      if (current >= deps.expiresAt) {
        deps.onInactive();
      } else if (current >= nextPreviewCheck) {
        nextPreviewCheck = current + PREVIEW_CHECK_INTERVAL_MS;
        checkAdmission();
      }
      return;
    }
    if (!deps.hostActive()) {
      if (!initialBinding || now() >= bindingDeadline) {
        deps.onInactive();
      } else if (!bindingCheckStarted) {
        bindingCheckStarted = true;
        checkAdmission();
      }
      return;
    }
    initialBinding = false;
  };
}
