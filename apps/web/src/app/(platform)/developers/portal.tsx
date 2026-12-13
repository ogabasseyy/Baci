'use client';

import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Menu,
  Moon,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { Logo } from '@/components/logo';
import { DocsSearch } from './docs-search';
import hero from './hero.module.css';
import content from './modules.module.css';
import styles from './portal.module.css';
import { type ExampleId, examples } from './request-examples';
import { RequestPanel } from './request-panel';
import './reference.css';

import { modules, nav } from './portal-data';

export function Portal({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<ExampleId>('quotes');
  const [active, setActive] = useState('overview');
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<'ask' | 'search' | null>(null);
  const [dark, setDark] = useState(false);
  // After the example changes height, realign the anchor below the mobile bar.
  useEffect(() => {
    if (
      active !== 'overview' &&
      window.matchMedia?.('(max-width: 1149px)').matches
    ) {
      document
        .getElementById(active)
        ?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
    }
  }, [active]);
  useEffect(() => {
    try {
      const theme = localStorage.getItem('baci-docs-theme');
      setDark(
        theme
          ? theme === 'dark'
          : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ??
              false)
      );
    } catch {
      /* Storage is optional in private browsing. */
    }
    const follow = () => {
      const id = window.location.hash.slice(1) || 'overview';
      setActive(id);
      setMenu(false);
      if (Object.hasOwn(examples, id)) setSelected(id as ExampleId);
    };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMode('search');
        setMenu(false);
      }
      if (event.key === 'Escape') {
        setMenu(false);
        setMode(null);
      }
    };
    follow();
    window.addEventListener('hashchange', follow);
    document.addEventListener('keydown', shortcut);
    return () => {
      window.removeEventListener('hashchange', follow);
      document.removeEventListener('keydown', shortcut);
    };
  }, []);
  return (
    <div className={styles.portal} data-theme={dark ? 'dark' : 'light'}>
      <header className={styles.header}>
        <div className={styles.bar}>
          <button
            type="button"
            aria-label={menu ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menu}
            aria-controls="docs-nav"
            className={styles.menu}
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
          <Link className={styles.brand} href="/" aria-label="Baci home">
            <Logo width={74} height={27} />
          </Link>
          <a className={styles.wordmark} href="#overview">
            Developers
          </a>
          <button
            aria-label="Search documentation"
            className={styles.search}
            type="button"
            onClick={() => {
              setMenu(false);
              setMode('search');
            }}
          >
            <Search size={17} />
            <span>Search docs</span>
            <kbd>⌘ K</kbd>
          </button>
          <button
            type="button"
            className={styles.theme}
            aria-label={dark ? 'Use light theme' : 'Use dark theme'}
            onClick={() => {
              setDark(!dark);
              try {
                localStorage.setItem(
                  'baci-docs-theme',
                  dark ? 'light' : 'dark'
                );
              } catch {
                /* Storage is optional in private browsing. */
              }
            }}
          >
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button
            type="button"
            className={styles.ask}
            onClick={() => {
              setMenu(false);
              setMode('ask');
            }}
          >
            <Sparkles size={16} />
            Ask Docs
          </button>
        </div>
      </header>
      {mode && <DocsSearch mode={mode} onClose={() => setMode(null)} />}
      <div className={styles.layout}>
        <nav
          id="docs-nav"
          aria-label="Documentation"
          className={styles.nav}
          data-open={menu}
        >
          {nav.map(([section, items]) => (
            <div key={section}>
              <p>{section}</p>
              {items.map(([id, label, Icon]) => (
                <a
                  key={id}
                  aria-current={active === id ? 'location' : undefined}
                  href={`#${id}`}
                  onClick={() => setMenu(false)}
                >
                  <Icon size={17} />
                  {label}
                </a>
              ))}
            </div>
          ))}
          <div>
            <a href="/openapi.json">
              View Platform OpenAPI <ArrowUpRight size={15} />
            </a>
            <a href="/llms.txt">
              Read Platform llms.txt <ArrowUpRight size={15} />
            </a>
            <Link href="/developers/submit">
              Submit a Storefront Template <ArrowUpRight size={15} />
            </Link>
          </div>
        </nav>
        <main id="main-content" className={styles.main}>
          <div className={hero.hero} id="overview">
            <div className={hero.intro}>
              <div className={hero.eyebrow}>
                <span /> Baci Developers
              </div>
              <h1>
                Build commerce <em>anywhere.</em>
              </h1>
              <p>
                Connect a storefront, marketplace or AI agent to Baci. Start
                with one API or follow an order from catalog to delivery.
              </p>
              <div className={hero.actions}>
                <a href="#partner-api">
                  Start integrating <ArrowRight size={16} />
                </a>
                <a
                  href="/partners/v1/openapi.json"
                  download="baci-partner-v1.json"
                >
                  <ArrowDownToLine size={16} />
                  OpenAPI 3.1
                </a>
              </div>
            </div>
          </div>
          <div className={content.body}>
            <div className={content.explore}>
              <h2>Explore the platform</h2>
              <div className={content.modules}>
                {modules.map(([id, label, summary, access, Icon]) => (
                  <a key={id} href={`#${id}`}>
                    <div>
                      <Icon size={20} />
                      <small data-access={access}>{access}</small>
                      <ArrowUpRight size={16} />
                    </div>
                    <strong>{label}</strong>
                    <span>{summary}</span>
                  </a>
                ))}
              </div>
              <p className={content.legend}>
                Public tools depend on storefront settings. Scoped APIs require
                a merchant credential. Approval means a separate opt-in.
              </p>
              <h2>Follow a credit order</h2>
              <div className={content.flow}>
                {(
                  [
                    'catalog',
                    'quotes',
                    'orders',
                    'payments',
                    'tracking',
                  ] as const
                ).map((id, index) => (
                  <a key={id} href={`#${id}`}>
                    <small>0{index + 1}</small>
                    {['Import', 'Quote', 'Order', 'Deposit', 'Track'][index]}
                    {index < 4 && <ChevronRight size={15} />}
                  </a>
                ))}
              </div>
              <p className={content.legend}>
                The merchant reviews the deposit before dispatch. Collect the
                outstanding balance on delivery.
              </p>
            </div>
            <RequestPanel selected={selected} onSelect={setSelected} />
            <article className="baci-reference">{children}</article>
          </div>
        </main>
      </div>
    </div>
  );
}
