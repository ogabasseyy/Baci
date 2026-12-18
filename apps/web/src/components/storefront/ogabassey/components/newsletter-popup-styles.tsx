const NEWSLETTER_STYLES = `
.ogabassey-newsletter-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgb(23 16 13 / 62%);
}

.ogabassey-newsletter-card {
  position: fixed;
  z-index: 100;
  inset-block-start: 50%;
  left: 50%;
  translate: -50% -50%;
  width: min(25rem, calc(100% - 2rem));
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  padding: clamp(1.125rem, 5vw, 1.75rem);
  border: 1px solid light-dark(#e3d8cf, #514039);
  border-radius: 1.25rem;
  background: light-dark(#fffaf5, #271f1b);
  color: light-dark(#281f1a, #fff6ef);
  box-shadow: 0 1.25rem 4rem rgb(23 16 13 / 24%);
  color-scheme: inherit;
  font-size: 0.875rem;
}

.ogabassey-newsletter-card :is(button, input):focus-visible {
  outline: 2px solid light-dark(#9d211c, #ff9d94);
  outline-offset: 3px;
}

.ogabassey-newsletter-icon {
  display: grid;
  width: 2.5rem;
  height: 2.5rem;
  place-items: center;
  border-radius: 0.75rem;
  background: light-dark(#e1eddd, #24382b);
  color: light-dark(#245934, #b0e4b4);
}

.ogabassey-newsletter-close {
  position: absolute;
  inset-block-start: 0.75rem;
  inset-inline-end: 0.75rem;
  display: grid;
  width: 2.75rem;
  height: 2.75rem;
  place-items: center;
  border-radius: 0.65rem;
}

.ogabassey-newsletter-title {
  margin-block: 0.75rem 0.25rem;
  font-size: 1.5rem;
  font-weight: 750;
  line-height: 1.2;
  letter-spacing: -0.025em;
}

.ogabassey-newsletter-description {
  margin-block-end: 1rem;
  color: light-dark(#5d4b42, #dac7bd);
  line-height: 1.5;
}

.ogabassey-newsletter-card label {
  display: block;
  margin-block-end: 0.375rem;
  font-weight: 650;
}

.ogabassey-newsletter-email {
  width: 100%;
  min-height: 2.75rem;
  padding: 0.625rem 0.75rem;
  border: 1px solid light-dark(#89766b, #99837a);
  border-radius: 0.625rem;
  background: light-dark(#fff, #1d1613);
  color: inherit;
  font-size: 1rem;
}

.ogabassey-newsletter-email::placeholder {
  color: light-dark(#6f5e54, #c0a99d);
}

.ogabassey-newsletter-error {
  margin-block-start: 0.5rem;
  color: light-dark(#a01d23, #ffaaa3);
}

.ogabassey-newsletter-status {
  color: light-dark(#245934, #b0e4b4);
  font-weight: 650;
}

.ogabassey-newsletter-submit {
  width: 100%;
  min-height: 2.75rem;
  margin-block-start: 0.75rem;
  border-radius: 0.625rem;
  background: #b92025;
  color: #fff;
  font-weight: 700;
}

.ogabassey-newsletter-submit:hover:not(:disabled) {
  background: #9d181d;
}

.ogabassey-newsletter-submit:disabled {
  opacity: 0.75;
}

.ogabassey-newsletter-dismiss {
  display: block;
  width: fit-content;
  min-height: 2.75rem;
  margin: 0.25rem auto -0.25rem;
  padding-inline: 1rem;
  border-radius: 0.625rem;
  color: light-dark(#5d4b42, #dac7bd);
  font-weight: 650;
}

.ogabassey-newsletter-close:hover,
.ogabassey-newsletter-dismiss:hover {
  background: light-dark(#f1e8e0, #392c25);
}
`;

export function NewsletterPopupStyles() {
  return (
    <style href="ogabassey-newsletter-popup" precedence="high">
      {NEWSLETTER_STYLES}
    </style>
  );
}
