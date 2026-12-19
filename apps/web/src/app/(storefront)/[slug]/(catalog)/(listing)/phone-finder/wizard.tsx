import {
  ArrowRight,
  BatteryCharging,
  Box,
  Check,
  HardDrive,
  MemoryStick,
  MonitorSmartphone,
  Radio,
  Search,
  Smartphone,
  Wallet,
  Zap,
} from 'lucide-react';
import { scores } from './match';
import { cash, conditionName } from './phone';

const icons = [
  BatteryCharging,
  Radio,
  MemoryStick,
  HardDrive,
  MonitorSmartphone,
  Zap,
];
const conditions = ['new', 'used', 'any'];

interface Props {
  step: number;
  budget: number;
  condition: string;
  min: number;
  picks: string[];
  summary: string[];
  count: number;
  setBudget: (n: number) => void;
  setCondition: (s: string) => void;
  setMin: (n: number) => void;
  setPicks: (p: string[]) => void;
  change: (n: number) => void;
  reset: () => void;
}
export function Wizard({
  step,
  budget,
  condition,
  min,
  picks,
  summary,
  count,
  setBudget,
  setCondition,
  setMin,
  setPicks,
  change,
  reset,
}: Props) {
  return (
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
            <button type="button" className="pf-edit" onClick={() => change(0)}>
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
          {['What’s your budget?', 'New or used?', 'What matters most?'][step]}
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
          {count} matching models · Up to {cash(budget)}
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
                reset();
                change(5);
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
              reset();
              change(step + 1);
            }}
          >
            {step === 2 ? 'Find my phone' : 'Continue'} <ArrowRight />
          </button>
        </div>
      </section>
    </div>
  );
}
