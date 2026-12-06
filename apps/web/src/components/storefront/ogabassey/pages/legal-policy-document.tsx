import { type LucideIcon, Mail } from 'lucide-react';
import type { ReactNode } from 'react';
import '../../trust/trust-policy-editorial.css';
import './legal-policy.css';

export interface LegalPolicyTopic {
  id: string;
  title: string;
}

interface LegalPolicyDocumentProps {
  title: string;
  subtitle: string;
  icon: LucideIcon;
  intro?: ReactNode;
  topics: LegalPolicyTopic[];
  children: ReactNode;
}

export function LegalPolicyDocument({
  title,
  subtitle,
  icon: Icon,
  intro,
  topics,
  children,
}: LegalPolicyDocumentProps) {
  return (
    <main className="oga-policy oga-legal-policy">
      <header className="oga-policy-hero oga-legal-hero">
        <span className="oga-policy-icon">
          <Icon size={26} aria-hidden="true" />
        </span>
        <h1>{title}</h1>
        <p className="oga-legal-subtitle">{subtitle}</p>
        {intro && <p className="oga-legal-intro">{intro}</p>}
      </header>
      <div className="oga-legal-layout">
        {topics.length > 1 && (
          <nav className="oga-legal-nav" aria-label="On this page">
            <p>On this page</p>
            <ul role="list">
              {topics.map(({ id, title }) => (
                <li key={id}>
                  <a href={`#${id}`}>{title}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="oga-legal-content">{children}</div>
      </div>
    </main>
  );
}

export function LegalPolicySection({
  id,
  title,
  icon: Icon,
  children,
  tone = 'plain',
}: LegalPolicyTopic & {
  icon?: LucideIcon;
  children: ReactNode;
  tone?: 'plain' | 'highlight';
}) {
  return (
    <section className="oga-legal-section" data-tone={tone}>
      <h2 id={id} tabIndex={-1}>
        {Icon && (
          <span className="oga-legal-section-icon">
            <Icon size={19} aria-hidden="true" />
          </span>
        )}
        {title}
      </h2>
      {children}
    </section>
  );
}

export function LegalPolicyContact({
  id,
  title,
  email,
  address,
  children,
}: LegalPolicyTopic & {
  email: string;
  address: string;
  children: ReactNode;
}) {
  return (
    <LegalPolicySection id={id} title={title} icon={Mail}>
      <p>{children}</p>
      <div className="oga-legal-contact">
        <a href={`mailto:${email}`}>{email}</a>
        <span>{address}</span>
      </div>
    </LegalPolicySection>
  );
}
