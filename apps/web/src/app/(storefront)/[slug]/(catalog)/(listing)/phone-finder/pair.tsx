import { ArrowUpDown } from 'lucide-react';
import { useState } from 'react';
import type { Phone } from './match';
import { capacity, cash, conditionName, Photo } from './phone';

export function Comparison({
  pair,
  choose,
}: {
  pair: Phone[];
  choose: (slot: number) => void;
}) {
  const [all, setAll] = useState(false);
  const [a, b] = pair;
  const diff = Math.abs(a.price - b.price);
  const low = a.price <= b.price ? a : b;
  const high = low === a ? b : a;
  const advantages = [
    high.network === '5G' && low.network === '4G' && '5G',
    low.ram && high.ram > low.ram && `${high.ram - low.ram} GB more RAM`,
    low.storage &&
      high.storage > low.storage &&
      `${high.storage - low.storage} GB more storage`,
    low.refresh && high.refresh > low.refresh && 'a higher refresh rate',
    low.battery && high.battery > low.battery && 'a larger battery',
  ]
    .filter(Boolean)
    .slice(0, 2);
  const rows: [string, keyof Phone, string, boolean?][] = [
    ['Network', 'network', ''],
    ['RAM', 'ram', ' GB', true],
    ['Storage', 'storage', ' GB', true],
    ['Condition', 'condition', ''],
    ['Battery', 'battery', ' mAh', true],
    ['Charging', 'charging', ' W', true],
    ['Display', 'screen', ''],
    ['Refresh rate', 'refresh', ' Hz', true],
    ['Main camera', 'camera', ' MP'],
    ['Chipset', 'chip', ''],
  ];
  const shown = rows.filter(
    ([, key]) => (a[key] || b[key]) && (all || a[key] !== b[key])
  );
  return (
    <section>
      <h1>Which phone fits you?</h1>
      <div className="pf-verdict">
        <b className="pf-tag">OUR TAKE</b>
        <p>
          {diff
            ? `Save ${cash(diff)} with the ${low.name}.`
            : `Both options cost ${cash(low.price)}.`}{' '}
          {diff > 0 && advantages.length > 0
            ? `Choose the ${high.name} for ${advantages.join(' and ')}.`
            : ''}{' '}
          {a.condition !== b.condition &&
            'These offers have different conditions.'}
        </p>
      </div>
      <div className="pf-duo">
        {pair.map((p, i) => (
          <div className="pf-card" key={p.id}>
            <Photo phone={p} eager />
            <div>
              <h3>{p.name}</h3>
              <p>{capacity(p)}</p>
              <strong>{cash(p.price)}</strong>
              <button
                type="button"
                className="pf-edit"
                onClick={() => choose(i)}
              >
                <ArrowUpDown size={14} /> Change
              </button>
              <a href={p.href} className="pf-go">
                View phone →
              </a>
            </div>
          </div>
        ))}
      </div>
      <div className="pf-between">
        <h2>{all ? 'Specifications' : 'Key differences'}</h2>
        <button type="button" className="pf-edit" onClick={() => setAll(!all)}>
          {all ? 'Differences only' : 'All specs'}
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th>Feature</th>
            {pair.map((p) => (
              <th key={p.id}>{p.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map(([label, key, unit, higher]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {pair.map((p, i) => {
                const val = p[key];
                const other = pair[1 - i][key];
                return (
                  <td
                    key={p.id}
                    className={higher && other && val > other ? 'pf-win' : ''}
                  >
                    {!val
                      ? 'Unlisted'
                      : key === 'condition'
                        ? conditionName(p.condition)
                        : val + unit}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!shown.length && (
        <p>No further differences in the listed specifications.</p>
      )}
    </section>
  );
}
