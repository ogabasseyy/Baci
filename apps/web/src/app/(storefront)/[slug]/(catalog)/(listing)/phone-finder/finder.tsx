'use client';
import { ArrowLeft, ArrowRight, Check, Plus, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { type Phone, shortlist } from './match';
import { Comparison } from './pair';
import { capacity, cash, conditionName, Photo } from './phone';
import { Picker } from './picker';
import { useComparison } from './use-comparison';
import { Wizard } from './wizard';
import '../../../../ogabassey/finder-tokens.css';
import './finder.css';
import './choices.css';
import './responsive.css';
import './details.css';
import './start.css';
export default function Finder({
  phones,
  initialPair,
  startPicking = false,
}: {
  phones: Phone[];
  initialPair: Phone[];
  startPicking?: boolean;
}) {
  const { step, setStep, pair, setPair } = useComparison(
    phones,
    initialPair,
    startPicking
  );
  const [fromList, setFromList] = useState(false);
  const [secondOnly, setSecondOnly] = useState<Phone>();
  const [slot, choose] = useState<number | null>(null);
  const [limit, setLimit] = useState(6);
  const top = useRef<HTMLElement>(null);
  const [budget, setBudget] = useState(450000);
  const [condition, setCondition] = useState('new');
  const [min, setMin] = useState(128);
  const [picks, setPicks] = useState<string[]>([]);
  const matches =
    step >= 4
      ? []
      : shortlist(
          phones,
          budget,
          step ? min : 0,
          step ? condition : 'any',
          step === 3 ? picks : []
        );
  const change = (s: number) => {
    if (s === 4) setFromList(step === 3);
    if (s === 5) setSecondOnly(undefined);
    setStep(s);
    setLimit(6);
    top.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };

  const selection = secondOnly ? [undefined, secondOnly] : pair;
  function select(p: Phone) {
    if (slot === null) return;
    choose(null);
    if (step === 5 && slot === 1 && !pair.length) {
      setSecondOnly(p);
      return;
    }
    const next = pair.slice();
    next[slot] = p;
    if (secondOnly) {
      next[1] = secondOnly;
      setSecondOnly(undefined);
    }
    setPair(next);
    if (step === 3 && next.length === 2) change(4);
  }
  const summary = [
    budget ? `Up to ${cash(budget)}` : 'Set a budget',
    conditionName(condition),
    min ? `${min} GB+` : 'Any storage',
    ...picks,
  ];
  return (
    <section aria-label="Phone finder" className="pf" tabIndex={-1} ref={top}>
      {step === 5 ? (
        <div className="pf-start">
          <button className="pf-edit" type="button" onClick={() => change(0)}>
            <ArrowLeft size={16} />
            Phone finder
          </button>
          <h1>Compare two phones</h1>
          <p>Choose a model and storage size for each phone.</p>
          <div className="pf-duo">
            {[0, 1].map((index) => {
              const phone = selection[index];
              return (
                <button
                  key={index}
                  type="button"
                  className="pf-slot"
                  aria-label={
                    phone
                      ? `Change phone ${index + 1}, ${phone.name}`
                      : `Choose phone ${index + 1}`
                  }
                  onClick={() => choose(index)}
                >
                  <small>Phone {index + 1}</small>
                  {phone ? (
                    <>
                      <Photo phone={phone} />
                      <strong>{phone.name}</strong>
                      <small>{capacity(phone)}</small>
                      {cash(phone.price)}
                    </>
                  ) : (
                    <>
                      <Plus size={32} />
                      <strong>Choose phone</strong>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="pf-go"
            disabled={pair.length !== 2}
            onClick={() => change(4)}
          >
            Compare phones
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      ) : step < 3 ? (
        <Wizard
          {...{
            step,
            budget,
            condition,
            min,
            picks,
            summary,
            setBudget,
            setCondition,
            setMin,
            setPicks,
            change,
          }}
          count={matches.length}
          reset={() => {
            setPair([]);
            setSecondOnly(undefined);
          }}
        />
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
          <button
            className="pf-edit"
            type="button"
            onClick={() => change(fromList ? 3 : 5)}
          >
            <ArrowLeft size={16} /> {fromList ? 'Shortlist' : 'Choose phones'}
          </button>
          <Comparison pair={pair} choose={choose} />
        </>
      )}

      {slot !== null && (
        <Picker
          phones={phones}
          slot={slot}
          exclude={selection[1 - slot]?.id}
          select={select}
          close={() => choose(null)}
        />
      )}
    </section>
  );
}
