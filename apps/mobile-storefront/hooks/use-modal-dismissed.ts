import { useEffect, useRef, useState } from 'react';
import { MODAL_DISMISS_FALLBACK_MS } from '@/constants/modal-dismiss';

/**
 * Tracks whether a React Native `Modal` has completed its native dismissal
 * animation so underlying ad placements remain suppressed until the modal is
 * fully gone (with a bounded fallback for platforms/test harnesses that do not
 * emit `Modal.onDismiss`).
 */
export function useModalDismissed(visible: boolean): {
  isModalActive: boolean;
  onModalDismiss: () => void;
} {
  const [isDismissed, setIsDismissed] = useState(!visible);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  if (visible && isDismissed) {
    setIsDismissed(false);
  }

  useEffect(() => {
    if (visible || isDismissed) return undefined;
    const timer = setTimeout(() => {
      if (!visibleRef.current) {
        setIsDismissed(true);
      }
    }, MODAL_DISMISS_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [visible, isDismissed]);

  const onModalDismiss = () => {
    if (!visibleRef.current) {
      setIsDismissed(true);
    }
  };

  return {
    isModalActive: visible || !isDismissed,
    onModalDismiss,
  };
}
