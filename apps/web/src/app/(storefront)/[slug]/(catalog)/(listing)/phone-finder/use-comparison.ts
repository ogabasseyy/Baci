import { useEffect, useState } from 'react';
import { type Phone, resolvePair } from './match';
export function useComparison(
  phones: Phone[],
  initialPair: Phone[],
  startPicking: boolean
) {
  const [step, setStep] = useState(
    initialPair.length === 2 ? 4 : startPicking ? 5 : 0
  );
  const [pair, setPair] = useState(initialPair);
  useEffect(() => {
    function openPair() {
      // Older preview links stored the selection in the browser fragment.
      const legacy = resolvePair(phones, window.location.hash.slice(1));
      if (legacy.length === 2) {
        setPair(legacy);
        setStep(4);
      }
    }
    openPair();
    window.addEventListener('hashchange', openPair);
    return () => window.removeEventListener('hashchange', openPair);
  }, [phones]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (step === 4)
      url.searchParams.set('compare', pair.map((p) => p.id).join(','));
    else if (step === 5) url.searchParams.set('compare', 'pick');
    else url.searchParams.delete('compare');
    if (resolvePair(phones, url.hash.slice(1)).length === 2) url.hash = '';
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url.href);
  }, [step, pair, phones]);
  return { step, setStep, pair, setPair };
}
