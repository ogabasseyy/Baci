export const STOREFRONT_PDP_SEMANTIC_CSS = `
@layer components {
  /* Skip offscreen groups as a unit. Keep individual cards available for
     fragment navigation and let print lay out the entire document. */
  @media screen {
    [data-ogabassey-pdp-server-spec-grid],
    .ogabassey-pdp-semantic-sections {
      content-visibility: auto;
      contain-intrinsic-block-size: auto 80rem;
    }
  }

  /* Keep the initial description margin inside the island when tabs mount. */
  [data-ogabassey-pdp-deferred-detail-client] {
    display: flow-root;
  }

  /* A spinner replaces each row of cards during fetch. Reserve only mounted
     rows so absent recommendations never leave a blank section. */
  [data-ogabassey-pdp-deferred-rails] > div > section {
    min-block-size: 28rem;
  }

  @media (min-width: 640px) {
    [data-ogabassey-pdp-deferred-rails] > div > section {
      min-block-size: 34rem;
    }
  }

  .ogabassey-pdp-details-region {
    background: var(--store-background, #ffffff);
    color: var(--store-background-text, #111827);
    isolation: isolate;
    padding-bottom: calc(7rem + env(safe-area-inset-bottom, 0px));
  }

  .ogabassey-pdp-semantic-sections {
    border-top: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 12%, transparent);
    display: grid;
    gap: 2rem;
    margin: 0 auto;
    max-width: 1400px;
    padding: 2rem 1rem 0;
  }

  [data-ogabassey-pdp-server-details] {
    display: grid;
    gap: 1rem;
    margin: 0 auto;
    max-width: 1400px;
    padding: 2rem 1rem 0;
  }

  .ogabassey-pdp-semantic-card {
    background: var(--store-background, #ffffff);
    border: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 12%, transparent);
    border-radius: 1.25rem;
    box-shadow: 0 18px 45px
      color-mix(in srgb, var(--store-background-text, #111827) 6%, transparent);
    color: var(--store-background-text, #111827);
    display: grid;
    gap: 1rem;
    padding: 1.25rem;
  }

  [data-ogabassey-pdp-server-details-card] {
    background: var(--store-background, #ffffff);
    border: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 12%, transparent);
    border-radius: 1.25rem;
    box-shadow: 0 18px 45px
      color-mix(in srgb, var(--store-background-text, #111827) 6%, transparent);
    color: var(--store-background-text, #111827);
    display: grid;
    gap: 1rem;
    padding: 1.25rem;
  }

  [data-ogabassey-pdp-server-details-eyebrow] {
    color: var(--store-primary, #d62027);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    margin: 0;
    text-transform: uppercase;
  }

  .ogabassey-pdp-semantic-card__title,
  .ogabassey-pdp-support-links__title,
  [data-ogabassey-pdp-server-details-title] {
    color: var(--store-background-text, #111827);
    font-size: 1.125rem;
    font-weight: 750;
    line-height: 1.25;
    margin: 0;
  }

  .ogabassey-pdp-server-details__rich-text {
    color: color-mix(
      in srgb,
      var(--store-background-text, #111827) 76%,
      transparent
    );
    line-height: 1.75;
    max-width: 74rem;
  }

  .ogabassey-pdp-server-details__rich-text :where(p, ul, ol) {
    margin: 0;
  }

  [data-ogabassey-pdp-server-spec-grid] {
    display: grid;
    gap: 1rem;
  }

  [data-ogabassey-pdp-server-spec-section] {
    border: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 10%, transparent);
    border-radius: 1rem;
    padding: 1rem;
  }

  [data-ogabassey-pdp-server-spec-heading] {
    color: var(--store-background-text, #111827);
    font-size: 1rem;
    font-weight: 750;
    line-height: 1.35;
    margin: 0;
  }

  [data-ogabassey-pdp-server-spec-list] {
    display: grid;
    gap: 0;
    margin: 1rem 0 0;
  }

  [data-ogabassey-pdp-server-spec-row] {
    border-top: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 10%, transparent);
    display: grid;
    gap: 0.35rem;
    padding: 0.75rem 0;
  }

  [data-ogabassey-pdp-server-spec-row] dt {
    color: color-mix(
      in srgb,
      var(--store-background-text, #111827) 68%,
      transparent
    );
    font-size: 0.875rem;
    font-weight: 700;
  }

  [data-ogabassey-pdp-server-spec-row] dd {
    color: var(--store-background-text, #111827);
    font-size: 0.9375rem;
    font-weight: 750;
    line-height: 1.5;
    margin: 0;
  }

  .ogabassey-pdp-semantic-card__list,
  .ogabassey-pdp-semantic-card__link-list,
  .ogabassey-pdp-support-links__list {
    display: grid;
    gap: 0.75rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .ogabassey-pdp-semantic-card__list {
    color: color-mix(
      in srgb,
      var(--store-background-text, #111827) 76%,
      transparent
    );
    font-size: 0.9375rem;
    line-height: 1.65;
  }

  .ogabassey-pdp-semantic-card__link {
    color: var(--store-primary, #d62027);
    font-size: 0.9375rem;
    font-weight: 700;
    text-decoration: none;
    text-underline-offset: 4px;
  }

  .ogabassey-pdp-semantic-card__link:hover {
    text-decoration: underline;
  }

  .ogabassey-pdp-semantic-card__description {
    color: color-mix(
      in srgb,
      var(--store-background-text, #111827) 70%,
      transparent
    );
    font-size: 0.9375rem;
    line-height: 1.65;
    margin: 0.25rem 0 0;
  }

  .ogabassey-pdp-semantic-card-grid {
    display: grid;
    gap: 1rem;
  }

  .ogabassey-pdp-semantic-card-grid__item {
    border: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 10%, transparent);
    border-radius: 1rem;
    display: flex;
    flex-direction: column;
    padding: 1rem;
  }

  .ogabassey-pdp-semantic-card-grid__eyebrow {
    color: var(--store-primary, #d62027);
    font-size: 0.75rem;
    font-weight: 800;
    letter-spacing: 0.16em;
    margin: 0;
    text-transform: uppercase;
  }

  .ogabassey-pdp-semantic-card-grid__title {
    color: var(--store-background-text, #111827);
    font-size: 1rem;
    font-weight: 750;
    line-height: 1.35;
    margin: 0.5rem 0 0;
  }

  .ogabassey-pdp-semantic-card-grid__secondary {
    margin-top: 1rem;
  }

  .ogabassey-pdp-support-links {
    border-top: 1px solid
      color-mix(in srgb, var(--store-background-text, #111827) 12%, transparent);
    padding-top: 2rem;
  }

  .ogabassey-pdp-support-links__list {
    margin-top: 1rem;
  }

  @media (min-width: 640px) {
    .ogabassey-pdp-semantic-card-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 768px) {
    .ogabassey-pdp-details-region {
      padding-bottom: 3rem;
    }

    .ogabassey-pdp-semantic-sections {
      padding-left: 1.5rem;
      padding-right: 1.5rem;
    }

    [data-ogabassey-pdp-server-details] {
      padding-left: 1.5rem;
      padding-right: 1.5rem;
    }

    .ogabassey-pdp-semantic-card,
    [data-ogabassey-pdp-server-details-card] {
      border-radius: 1.5rem;
      padding: 1.5rem;
    }

    [data-ogabassey-pdp-server-spec-grid] {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 1280px) {
    .ogabassey-pdp-semantic-card-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (prefers-color-scheme: dark) {
    .storefront-variant-ogabassey.storefront-mode-system
      :is(
        [data-ogabassey-pdp-server-details-eyebrow],
        .ogabassey-pdp-semantic-card__link,
        .ogabassey-pdp-semantic-card-grid__eyebrow
      ) {
      color: var(--storefront-dark-accent, var(--store-primary, #d62027));
    }
  }
}
`;
