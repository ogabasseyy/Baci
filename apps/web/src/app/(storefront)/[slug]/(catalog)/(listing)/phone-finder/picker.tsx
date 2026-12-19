import { ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Phone } from './match';
import { capacity, cash, Photo } from './phone';
export function Picker({
  phones,
  exclude,
  slot,
  select,
  close,
}: {
  phones: Phone[];
  exclude?: string;
  slot: number;
  select: (p: Phone) => void;
  close: () => void;
}) {
  const picker = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [pickerLimit, setPickerLimit] = useState(12);
  useEffect(() => {
    const dialog = picker.current;
    dialog?.showModal?.();
    dialog?.querySelector('input')?.focus();
    return () => dialog?.close?.();
  }, []);
  const words = query.toLowerCase().trim().split(/\s+/);
  const search = phones
    .filter((p) => {
      if (p.id === exclude) return false;
      if (!query.trim()) return true;
      const name = [p.name, capacity(p), p.network].join(' ').toLowerCase();
      return words.every((w) => name.includes(w));
    })
    .sort((a, b) => a.price - b.price);
  return (
    <dialog onCancel={close} ref={picker} aria-label="Choose a phone">
      <div className="pf-between">
        <h2>Choose phone {slot + 1}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setPickerLimit(12);
          setQuery(e.target.value);
        }}
        placeholder="Search by model, brand or storage"
        aria-label="Search phones"
      />
      <div className="pf-results" key={query + slot}>
        {!search.length && <p>No matches. Try a shorter model name.</p>}
        {search.slice(0, pickerLimit).map((p) => (
          <button type="button" key={p.id} onClick={() => select(p)}>
            <Photo phone={p} />
            <span>
              {p.name}
              <small>{capacity(p)}</small>
            </span>
            <b>{cash(p.price)}</b>
            <ChevronRight size={16} />
          </button>
        ))}
        {search.length > pickerLimit && (
          <button
            type="button"
            onClick={() => setPickerLimit(pickerLimit + 12)}
          >
            Show more results
          </button>
        )}
      </div>
    </dialog>
  );
}
