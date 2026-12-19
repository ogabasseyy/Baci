'use client';
import {
  ArrowLeft,
  ArrowRight,
  BatteryCharging,
  Box,
  Check,
  ChevronRight,
  HardDrive,
  MemoryStick,
  MonitorSmartphone,
  Radio,
  Search,
  Smartphone,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Phone, resolvePair, scores, shortlist } from './match';
import { Comparison } from './pair';
import './finder.css';

import { capacity, cash, conditionName, Photo } from './phone';

const icons = [
  BatteryCharging,
  Radio,
  MemoryStick,
  HardDrive,
  MonitorSmartphone,
  Zap,
];
const conditions = ['new', 'used', 'any'];
export default function Finder({
  phones,
  initialPair,
}: {
  phones: Phone[];
  initialPair: Phone[];
}) {
  const [step, setStep] = useState(initialPair.length === 2 ? 4 : 0);
  const [budget, setBudget] = useState(450000);
  const [condition, setCondition] = useState('new');
  const [min, setMin] = useState(128);
  const [picks, setPicks] = useState<string[]>([]);
  const [pair, setPair] = useState<Phone[]>(initialPair);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(6);
  const [pickerLimit, setPickerLimit] = useState(40);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [slot, setSlot] = useState(0);
  const picker = useRef<HTMLDialogElement>(null);
  const top = useRef<HTMLElement>(null);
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
    if (step !== 4) return;
    const url = new URL(window.location.href);
    const ids = pair.map((p) => p.id).join(',');
    if (url.searchParams.get('compare') === ids && !url.hash.includes(','))
      return;
    url.searchParams.set('compare', ids);
    if (url.hash.includes(',')) url.hash = '';
    window.history.replaceState(window.history.state, '', url.href);
  }, [step, pair]);
  const matches =
    step === 4
      ? []
      : shortlist(
          phones,
          budget,
          step ? min : 0,
          step ? condition : 'any',
          step === 3 ? picks : []
        );
  const change = (s: number) => {
    if (s !== 4) {
      const url = new URL(window.location.href);
      url.searchParams.delete('compare');
      if (url.hash.includes(',')) url.hash = '';
      if (url.href !== window.location.href)
        window.history.replaceState(window.history.state, '', url.href);
    }
    setStep(s);
    setLimit(6);
    top.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  function choose(index: number) {
    setPickerLimit(40);
    setPickerOpen(true);
    setSlot(index);
    setQuery('');
    picker.current?.showModal();
  }
  function select(p: Phone) {
    const next = pair.slice();
    next[slot] = p;
    setPair(next);
    if (next.length === 1 && step === 0) {
      setPickerLimit(40);
      setSlot(1);
      setQuery('');
      picker.current?.querySelector('input')?.focus();
      return;
    }
    picker.current?.close();
    if (next.length === 2) change(4);
    else change(3);
  }
  const search = pickerOpen
    ? phones
        .filter(
          (p) =>
            p.id !== pair[1 - slot]?.id &&
            query
              .toLowerCase()
              .trim()
              .split(/\s+/)
              .every((word) =>
                `${p.name} ${capacity(p)} ${p.network}`
                  .toLowerCase()
                  .includes(word)
              )
        )
        .sort((a, b) => a.price - b.price)
    : [];
  const summary = [
    budget ? `Up to ${cash(budget)}` : 'Set a budget',
    conditionName(condition),
    min ? `${min} GB+` : 'Any storage',
    ...picks,
  ];
  return (
    <section aria-label="Phone finder" className="pf" tabIndex={-1} ref={top}>
      {step < 3 ? (
        <div className="pf-flow">
          <aside>
            <span className="pf-tag">PHONE FINDER</span>
            <h2>{step ? 'Your search' : 'Find your phone'}</h2>
            {step === 0 ? (
              <p>
                Three quick questions.
                <br />A shortlist that fits.
              </p>
            ) : (
              <>
                {['Budget', 'Condition', 'Storage']
                  .slice(0, step === 1 ? 1 : 3)
                  .map((label, i) => (
                    <div className="pf-choice" key={label}>
                      <small>{label}</small>
                      <strong>{summary[i]}</strong>
                    </div>
                  ))}
                <button
                  type="button"
                  className="pf-edit"
                  onClick={() => change(0)}
                >
                  Edit choices
                </button>
              </>
            )}
            <div className="pf-stamp">
              {step ? <Search size={43} /> : <Wallet size={43} />}
              <span>✦</span>
            </div>
          </aside>
          <section className="pf-form">
            <div className="pf-mobile-label">
              <span className="pf-tag">PHONE FINDER</span>
              {step > 0 && (
                <button type="button" onClick={() => change(0)}>
                  Edit budget
                </button>
              )}
            </div>
            <div className="pf-steps">
              {[0, 1, 2].map((n) => (
                <span key={n} className={step >= n ? 'pf-reached' : ''}>
                  {step > n ? <Check size={16} /> : n + 1}
                </span>
              ))}
              <small>Step {step + 1} of 3</small>
            </div>
            <h1>
              {
                ['What’s your budget?', 'New or used?', 'What matters most?'][
                  step
                ]
              }
            </h1>
            {step === 0 ? (
              <>
                <p>Set the most you want to spend on a phone.</p>
                <label className="pf-money">
                  ₦
                  <input
                    aria-label="Maximum price in naira"
                    inputMode="numeric"
                    value={budget ? budget.toLocaleString('en-NG') : ''}
                    onChange={(e) =>
                      setBudget(
                        Number(e.target.value.replace(/\D/g, '').slice(0, 8))
                      )
                    }
                  />
                </label>
                <input
                  type="range"
                  aria-label="Budget"
                  min={0}
                  max={Math.max(1500000, budget)}
                  step={5000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                />
                <div className="pf-between">
                  <small>₦0</small>
                  <small>{cash(Math.max(1500000, budget))}</small>
                </div>
                <div className="pf-options">
                  {[200, 300, 450, 600, 1000].map((n) => (
                    <button
                      type="button"
                      key={n}
                      aria-pressed={budget === n * 1000}
                      onClick={() => setBudget(n * 1000)}
                    >
                      ₦{n === 1000 ? '1m' : `${n}k`}
                    </button>
                  ))}
                </div>
              </>
            ) : step === 1 ? (
              <>
                <div className="pf-tiles pf-conditions">
                  {conditions.map((c, i) => {
                    const Icon = [Box, Smartphone, MonitorSmartphone][i];
                    return (
                      <button
                        type="button"
                        key={c}
                        aria-pressed={condition === c}
                        onClick={() => setCondition(c)}
                      >
                        <Icon />
                        {conditionName(c)}
                        <i>{condition === c && <Check />}</i>
                      </button>
                    );
                  })}
                </div>
                <h2>Minimum storage</h2>
                <div className="pf-options">
                  {[0, 64, 128, 256, 512].map((n) => (
                    <button
                      type="button"
                      key={n}
                      aria-pressed={min === n}
                      onClick={() => setMin(n)}
                    >
                      {n ? `${n} GB` : 'Any'}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p>Pick up to three. Your first choice matters most.</p>
                <div className="pf-tiles">
                  {Object.keys(scores).map((key, i) => {
                    const Icon = icons[i];
                    const active = picks.includes(key);
                    return (
                      <button
                        type="button"
                        key={key}
                        disabled={!active && picks.length === 3}
                        aria-pressed={active}
                        onClick={() =>
                          setPicks(
                            active
                              ? picks.filter((x) => x !== key)
                              : [...picks, key]
                          )
                        }
                      >
                        <Icon />
                        {key}
                        <i>{active && picks.indexOf(key) + 1}</i>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <p className="pf-count" aria-live="polite">
              {matches.length} matching models · Up to {cash(budget)}
            </p>
            <div className="pf-between">
              {step ? (
                <button
                  type="button"
                  className="pf-edit"
                  onClick={() => change(step - 1)}
                >
                  Back
                </button>
              ) : (
                <button
                  type="button"
                  className="pf-edit"
                  onClick={() => {
                    setPair([]);
                    choose(0);
                  }}
                >
                  Compare two phones
                </button>
              )}
              <button
                type="button"
                className="pf-go"
                disabled={!budget}
                onClick={() => {
                  setPair([]);
                  change(step + 1);
                }}
              >
                {step === 2 ? 'Find my phone' : 'Continue'} <ArrowRight />
              </button>
            </div>
          </section>
        </div>
      ) : step === 3 ? (
        <section>
          <div className="pf-between">
            <h1>Your shortlist</h1>
            <button type="button" className="pf-edit" onClick={() => change(0)}>
              Edit choices
            </button>
          </div>
          <div className="pf-tags">
            {summary.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
          <div className="pf-tray">
            {pair.length > 0 && (
              <div className="pf-chosen">
                {pair.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-label={`Remove ${p.name}`}
                    onClick={() => setPair(pair.filter((x) => x.id !== p.id))}
                  >
                    <Photo phone={p} />
                    <span>{p.name}</span>
                    <X size={14} />
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => choose(pair.length === 2 ? 1 : pair.length)}
            >
              <Search size={18} />{' '}
              {pair.length === 2 ? 'Change phone' : 'Add a phone'}
            </button>
            <button
              type="button"
              className="pf-go"
              disabled={pair.length !== 2}
              onClick={() => change(4)}
            >
              Compare ({pair.length}/2) <ArrowRight />
            </button>
          </div>
          {!matches.length && (
            <p>
              No matching phones. Try a larger budget or a lower storage
              minimum.
            </p>
          )}
          <div className="pf-cards">
            {matches.slice(0, limit).map((p, i) => {
              const checked = pair.some((x) => x.id === p.id);
              return (
                <div className="pf-card" key={p.id}>
                  <Photo phone={p} />
                  <div>
                    <small>
                      {i === 0 && picks.length ? 'Top match · ' : ''}
                      {p.network}
                    </small>
                    <h3>{p.name}</h3>
                    <p>{capacity(p)}</p>
                    <strong>{cash(p.price)}</strong>
                    <p>
                      {[
                        p.battery && `${p.battery} mAh`,
                        p.refresh && `${p.refresh} Hz`,
                        p.charging && `${p.charging} W`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="pf-between">
                    <a href={p.href}>View phone</a>
                    <button
                      type="button"
                      aria-pressed={checked}
                      disabled={!checked && pair.length === 2}
                      onClick={() =>
                        setPair(
                          checked
                            ? pair.filter((x) => x.id !== p.id)
                            : [...pair, p]
                        )
                      }
                    >
                      {checked ? <Check size={16} /> : '+'} Compare
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {limit < matches.length && (
            <button
              type="button"
              className="pf-more"
              onClick={() => setLimit(limit + 6)}
            >
              Show more phones
            </button>
          )}
        </section>
      ) : (
        <>
          <button className="pf-edit" type="button" onClick={() => change(3)}>
            <ArrowLeft size={16} /> Shortlist
          </button>
          <Comparison pair={pair} choose={choose} />
        </>
      )}
      <dialog
        onClose={() => setPickerOpen(false)}
        ref={picker}
        aria-label="Choose a phone"
      >
        <div className="pf-between">
          <h2>Choose phone {slot + 1}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={() => picker.current?.close()}
          >
            <X />
          </button>
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setPickerLimit(40);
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
              onClick={() => setPickerLimit(pickerLimit + 40)}
            >
              Show more results
            </button>
          )}
        </div>
      </dialog>
    </section>
  );
}
