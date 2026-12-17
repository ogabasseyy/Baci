import type { ReactNode } from 'react';

// Only the known, media-free starter backgrounds receive artwork. Keep
// the persisted gradient within the portable builder contract.
export function isStarterCover(gradient?: string) {
  return /^linear-gradient\(135deg, var\(--store-(primary|accent|background)\), var\(--store-(primary|accent|background)\)\)$/.test(
    gradient ?? ''
  );
}

/** Editor-free presentation extracted from the production Hero component.
 * Actions are supplied by the adapter; no navigation, animation or cart effects here.
 */
export function HeroPresentation({
  title,
  subtitle,
  align,
  padding,
  backgroundImage,
  backgroundGradient,
  overlay,
  headingLevel = 'h1',
  action,
}: {
  title: string;
  subtitle: string;
  align: 'left' | 'center' | 'right';
  padding: 'small' | 'medium' | 'large';
  backgroundImage?: string;
  backgroundGradient?: string;
  overlay?: boolean;
  headingLevel?: 'h1' | 'h2' | 'div';
  action: ReactNode;
}) {
  const Heading = headingLevel;
  const gradient = Boolean(backgroundGradient && !backgroundImage);
  const cover = gradient && isStarterCover(backgroundGradient);
  const shaded = gradient || Boolean(overlay && backgroundImage);
  return (
    <section
      className={`relative baci-hero ${{ small: 'py-12', medium: 'py-24', large: 'py-32' }[padding]}`}
      style={{
        paddingBlock:
          cover && padding === 'large'
            ? 'clamp(4.5rem, 10vw, 8rem)'
            : { small: '3rem', medium: '6rem', large: '8rem' }[padding],
        backgroundImage: backgroundImage
          ? `url(${backgroundImage})`
          : backgroundGradient,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
      aria-label="Hero Banner"
    >
      {cover && (
        <span
          data-starter-art=""
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            background: [
              'repeating-radial-gradient(circle at 96% 103%,transparent 0 8px,color-mix(in srgb, var(--store-background) 32%, transparent) 9px 10px,transparent 11px 14px)',
              'radial-gradient(circle at 90% 0%, var(--store-primary) 0% 15%, transparent 15.2%)',
              'radial-gradient(ellipse at 8% 115%, var(--store-primary) 0% 30%, transparent 30.2%)',
              'radial-gradient(ellipse at 98% 115%, var(--store-primary) 0% 28%, transparent 28.2%)',
            ].join(', '),
          }}
        />
      )}
      {shaded ? (
        <div
          className="absolute inset-0 baci-overlay"
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor:
              'var(--theme-hero-overlay, var(--theme-foreground))',
            opacity: gradient ? 0.6 : 0.4,
          }}
          aria-hidden="true"
        />
      ) : null}
      <div
        className={`container px-4 md:px-6 flex flex-col gap-4 relative z-10 baci-container baci-hero-content ${{ left: 'items-start text-left', center: 'items-center text-center', right: 'items-end text-right' }[align]}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          ...(cover
            ? {
                paddingInline: 'clamp(1.25rem,5vw,4rem)',
                maxWidth: '80rem',
                marginInline: 'auto',
              }
            : {}),
          gap: '1rem',
          position: 'relative',
          zIndex: 1,
          textAlign: align,
          alignItems: {
            left: 'flex-start',
            center: 'center',
            right: 'flex-end',
          }[align],
          color: shaded
            ? 'var(--theme-hero-foreground, var(--theme-background))'
            : undefined,
        }}
      >
        <Heading
          style={
            cover
              ? {
                  fontSize: 'clamp(2.4rem,6vw,5rem)',
                  maxWidth: '16ch',
                  lineHeight: 1.02,
                  letterSpacing: '-0.052em',
                  textWrap: 'balance',
                  overflowWrap: 'anywhere',
                  margin: 0,
                }
              : undefined
          }
          className="text-4xl md:text-6xl font-bold tracking-tighter"
        >
          {title}
        </Heading>
        <p
          style={
            cover
              ? {
                  fontSize: 'clamp(1rem,2vw,1.25rem)',
                  maxWidth: '38ch',
                  textWrap: 'balance',
                  margin: 0,
                }
              : undefined
          }
          className="text-xl max-w-[700px] opacity-90"
        >
          {subtitle}
        </p>
        {action}
      </div>
    </section>
  );
}
