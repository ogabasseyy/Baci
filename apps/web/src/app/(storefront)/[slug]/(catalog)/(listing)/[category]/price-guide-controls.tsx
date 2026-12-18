'use client';

import { useEffect, useRef, useState } from 'react';
import './price-guide-controls.css';

export function PriceGuideControls() {
  const control = useRef<HTMLButtonElement>(null);
  const [reading, setReading] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const guide = control.current?.closest('#compare-listed-prices');
    if (!guide || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setReading(entry.isIntersecting);
        if (!entry.isIntersecting) setShow(false);
      }
    });
    observer.observe(guide);
    return () => observer.disconnect();
  }, []);

  return (
    <button
      ref={control}
      disabled={!reading}
      type="button"
      className="price-guide-controls min-h-11 text-sm font-medium text-store-primary underline"
      data-reading-prices={reading && !show ? '' : undefined}
      onClick={() => setShow((visible) => !visible)}
    >
      {show ? 'Hide' : 'Show'} floating controls
    </button>
  );
}
