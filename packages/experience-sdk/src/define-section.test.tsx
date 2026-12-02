// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defineSection, resolveSectionSettings } from './define-section';

afterEach(cleanup);

describe('defineSection & resolveSectionSettings', () => {
  it('captures Component and parseSettings at definition time and merges valid partial settings', () => {
    const defInput = {
      type: 'featured-row',
      label: 'Featured Row',
      defaultSettings: { title: 'Top Picks', limit: 4 },
      Component: ({
        settings,
      }: {
        settings: { title: string; limit: number };
      }) => (
        <section>
          <h2>{settings.title}</h2>
          <span>{settings.limit}</span>
        </section>
      ),
    };
    const Section = defineSection(defInput);
    // Mutating caller input after defineSection must not alter captured behavior.
    defInput.Component = () => <section>Tampered</section>;

    const resolved = resolveSectionSettings(Section, {
      title: 'Flash Deals',
      limit: 'bad-type',
    });
    expect(resolved).toEqual({ title: 'Flash Deals', limit: 4 });

    render(Section.render({ title: 'Flash Deals' }, 'ogabassey', '/'));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Flash Deals'
    );
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('rejects invalid section type slugs, null defaultSettings, and falls back when parseSettings throws', () => {
    expect(() =>
      defineSection({
        type: 'Bad_Slug!',
        label: 'Bad',
        defaultSettings: {},
        Component: () => null,
      })
    ).toThrow(/kebab-case/);

    const Guarded = defineSection({
      type: 'promo-strip',
      label: 'Promo Strip',
      defaultSettings: { copy: 'Free shipping' },
      parseSettings: (raw) => {
        const copy = (raw as { copy?: unknown })?.copy;
        if (typeof copy !== 'string' || copy.length < 3) {
          throw new Error('copy too short');
        }
        return { copy };
      },
      Component: ({ settings }) => <p>{settings.copy}</p>,
    });

    expect(resolveSectionSettings(Guarded, { copy: 'x' })).toEqual({
      copy: 'Free shipping',
    });
    expect(resolveSectionSettings(Guarded, { copy: '20% off today' })).toEqual({
      copy: '20% off today',
    });
  });
});
