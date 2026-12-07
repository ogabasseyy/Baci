type GeometryImporter = () => Promise<
  typeof import('./is-nigeria-recovery-pin')
>;

async function swallowLateRejection(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {
    // Late module load errors after abort should not surface as unhandled rejections.
  }
}

/**
 * Dynamically imports the Nigeria boundary geometry module while bounding the
 * wait against an `AbortSignal` so timed-out or superseded requests do not stall.
 */
export async function loadNigeriaRecoveryPin(
  signal: AbortSignal,
  importer: GeometryImporter = () => import('./is-nigeria-recovery-pin')
): Promise<(latitude: number, longitude: number) => boolean> {
  if (signal.aborted) {
    throw new DOMException('Geometry module import aborted', 'AbortError');
  }

  const importPromise = importer();
  void swallowLateRejection(importPromise);

  return await new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('Geometry module import aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    void (async () => {
      try {
        const mod = await importPromise;
        resolve(mod.isNigeriaRecoveryPin);
      } catch (error) {
        reject(error);
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    })();
  });
}
