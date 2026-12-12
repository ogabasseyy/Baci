'use client';

import { Check, ChevronDown, Copy, Terminal } from 'lucide-react';
import { useState } from 'react';
import styles from './console.module.css';
import {
  buildRequest,
  type ExampleId,
  examples,
  type Language,
  languages,
} from './request-examples';

export function RequestPanel({
  selected,
  onSelect,
}: {
  selected: ExampleId;
  onSelect: (id: ExampleId) => void;
}) {
  const [language, setLanguage] = useState<Language>('cURL');
  const [copied, setCopied] = useState('');
  const entry = examples[selected];
  const code = buildRequest(entry, language);
  const method = 'body' in entry ? 'POST' : 'GET';
  const [path] = entry.path.split('?');
  const displayPath = path.replace(/20000000-[0-9-]+/, '{orderId}');
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
    } catch {
      setCopied('failed');
    }
  }
  const parts = code.split(
    /("[^"\n]*"|\b(?:const|await|import|curl|print|fetch|requests|console|response|os)\b|\$[A-Z_]+|\b\d+\b)/g
  );
  let offset = 0;
  return (
    <aside className={styles.panel} aria-label="Request examples" id="examples">
      <div className={styles.title}>
        <Terminal size={17} aria-hidden />
        Request examples
      </div>
      <div className={styles.console}>
        <div className={styles.choice}>
          <span data-method={method}>{method}</span>
          <select
            aria-label="Choose endpoint"
            value={selected}
            onChange={(event) => {
              onSelect(event.target.value as ExampleId);
              setCopied('');
            }}
          >
            {Object.entries(examples).map(([id, item]) => (
              <option key={id} value={id}>
                {item.label}
              </option>
            ))}
          </select>
          <ChevronDown size={16} aria-hidden />
        </div>
        <div className={styles.tabs}>
          {languages.map((lang) => (
            <button
              type="button"
              key={lang}
              aria-pressed={lang === language}
              onClick={() => {
                setLanguage(lang);
                setCopied('');
              }}
            >
              {lang}
            </button>
          ))}
          <button
            type="button"
            aria-label="Copy request"
            title="Copy request"
            onClick={copy}
          >
            {copied === code ? (
              <>
                <Check size={14} />
                Copied
              </>
            ) : (
              <Copy size={15} />
            )}
          </button>
        </div>
        <pre>
          <code>
            {parts.map((part, i) => {
              offset += part.length;
              if (i % 2 === 0) return part;
              return (
                <span
                  key={offset}
                  className={
                    part.startsWith('"')
                      ? parts[i + 1]?.startsWith(':')
                        ? styles.property
                        : styles.literal
                      : styles.keyword
                  }
                >
                  {part}
                </span>
              );
            })}
          </code>
        </pre>
        <div className={styles.result}>
          <div>
            <span>{entry.status}</span>Expected response
          </div>
          <p>{entry.result}</p>
        </div>
      </div>
      <p role="status" className={styles.help}>
        {copied === 'failed' ? (
          'Select the code and copy it manually.'
        ) : copied === code ? (
          'Request copied. Replace example values before running.'
        ) : (
          <>
            Set <code>BACI_BASE_URL</code> to your assigned API base and{' '}
            <code>{entry.token}</code> to your server credential.{' '}
            {entry.key ? 'Use one IDEMPOTENCY_KEY per operation. ' : ''}Replace
            sample values before running.
          </>
        )}
      </p>
      <a
        className={styles.anchor}
        href={`#${selected === 'receipt' ? 'prepaid' : selected}`}
      >
        Read the {displayPath} guide →
      </a>
    </aside>
  );
}
