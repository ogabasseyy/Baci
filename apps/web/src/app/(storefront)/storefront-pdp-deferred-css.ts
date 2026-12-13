export const STOREFRONT_PDP_DEFERRED_CSS = `  /* Skip offscreen groups as a unit. Keep individual cards available for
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

`;
