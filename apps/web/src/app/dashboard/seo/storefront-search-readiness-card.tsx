import Link from 'next/link';
import type {
  SearchReadinessFindingCode,
  StorefrontSearchReadinessAssessment,
} from './build-storefront-search-readiness-assessment';

const FINDING_LABELS: Partial<Record<SearchReadinessFindingCode, string>> = {
  missing_custom_site_title:
    'Set a custom storefront SEO title (avoid blank or generic "Official Online Store" titles)',
};

export function StorefrontSearchReadinessCard({
  assessment,
}: {
  assessment: StorefrontSearchReadinessAssessment;
}) {
  const title =
    assessment.tier === 'blocked'
      ? 'Blocked from search indexing'
      : assessment.tier === 'enhanced'
        ? 'Enhanced foundation'
        : 'Indexable foundation';
  const findings = [...assessment.blockers, ...assessment.improvements];

  return (
    <section aria-labelledby="storefront-search-readiness-title">
      <h2 id="storefront-search-readiness-title">{title}</h2>
      {findings.length > 0 ? (
        <ul>
          {findings.map((finding) => (
            <li key={finding.code}>
              <Link href={finding.href}>
                {FINDING_LABELS[finding.code] ??
                  finding.code.replaceAll('_', ' ')}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No bounded storefront improvements are currently listed.</p>
      )}
    </section>
  );
}
