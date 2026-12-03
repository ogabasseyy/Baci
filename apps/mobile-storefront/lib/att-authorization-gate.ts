type Listener = () => void;

let pending = false;
const listeners = new Set<Listener>();

/**
 * Coordinates iOS App Tracking Transparency (ATT) settlement with mobile ad
 * readiness so session-start ad placements wait for the tracking prompt to
 * settle before issuing their first AdMob request.
 */
export const attAuthorizationGate = {
  isPending(): boolean {
    return pending;
  },
  setPending(next: boolean): void {
    if (pending === next) return;
    pending = next;
    for (const listener of listeners) {
      listener();
    }
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
