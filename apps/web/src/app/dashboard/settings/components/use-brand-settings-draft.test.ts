// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useBrandSettingsDraft } from './use-brand-settings-draft';

describe('useBrandSettingsDraft', () => {
  it('normalizes initial settings and starts clean with revision 0', () => {
    const { result } = renderHook(() =>
      useBrandSettingsDraft({
        assistant_name: '  Amina  ',
        seo_title_separator: '—',
        allow_agent_discovery: true,
      })
    );

    expect(result.current.value).toEqual({
      assistant_name: 'Amina',
      seo_title_separator: '—',
      allow_agent_discovery: true,
    });
    expect(result.current.edited).toBe(false);
    expect(result.current.errors).toEqual({});
    expect(result.current.getRevision()).toBe(0);
  });

  it('tracks draft revisions on update and clears prior validation errors', () => {
    const { result } = renderHook(() => useBrandSettingsDraft({}));

    act(() => {
      result.current.update({
        assistant_name: 'x'.repeat(45),
      });
    });

    expect(result.current.edited).toBe(true);
    expect(result.current.getRevision()).toBe(1);

    let valid = true;
    act(() => {
      valid = result.current.validateForSubmit();
    });
    expect(valid).toBe(false);
    expect(result.current.errors.assistant_name).toBeDefined();

    act(() => {
      result.current.update({
        assistant_name: 'Bola',
      });
    });

    expect(result.current.getRevision()).toBe(2);
    expect(result.current.errors).toEqual({});

    act(() => {
      valid = result.current.validateForSubmit();
    });
    expect(valid).toBe(true);
    expect(result.current.errors).toEqual({});
  });

  it('skips validation when draft has not been edited', () => {
    const { result } = renderHook(() => useBrandSettingsDraft({}));

    let valid = false;
    act(() => {
      valid = result.current.validateForSubmit();
    });
    expect(valid).toBe(true);
    expect(result.current.errors).toEqual({});
  });

  it('adopts saved settings only when the captured revision still matches (stale-save guard)', () => {
    const { result } = renderHook(() =>
      useBrandSettingsDraft({ assistant_name: 'Initial' })
    );

    act(() => {
      result.current.update({ assistant_name: 'First Edit' });
    });
    const capturedRevision = result.current.getRevision();

    // User makes a newer edit while the first save is still in flight.
    act(() => {
      result.current.update({ assistant_name: 'Newer In-Flight Edit' });
    });

    // Stale save resolves with the older revision: must NOT clobber newer edit.
    act(() => {
      result.current.adoptSaved(
        { assistant_name: 'First Edit' },
        capturedRevision
      );
    });
    expect(result.current.value.assistant_name).toBe('Newer In-Flight Edit');
    expect(result.current.edited).toBe(true);

    // Current save resolves with the latest revision: adopts and clears dirty flag.
    const latestRevision = result.current.getRevision();
    act(() => {
      result.current.adoptSaved(
        {
          assistant_name: '  Newer In-Flight Edit  ',
          allow_agent_discovery: false,
        },
        latestRevision
      );
    });
    expect(result.current.value).toEqual({
      assistant_name: 'Newer In-Flight Edit',
      allow_agent_discovery: false,
    });
    expect(result.current.edited).toBe(false);
  });

  it('resets value, dirty state, errors, and revision on merchant switch', () => {
    const { result } = renderHook(() =>
      useBrandSettingsDraft({ assistant_name: 'Store A Helper' })
    );

    act(() => {
      result.current.update({ assistant_name: 'x'.repeat(45) });
    });
    act(() => {
      result.current.validateForSubmit();
    });
    expect(result.current.errors.assistant_name).toBeDefined();

    let returnedNormalized: unknown;
    act(() => {
      returnedNormalized = result.current.reset({
        assistant_name: '  Store B Helper  ',
        seo_title_separator: '-',
      });
    });

    expect(returnedNormalized).toEqual({
      assistant_name: 'Store B Helper',
      seo_title_separator: '-',
    });
    expect(result.current.value).toEqual({
      assistant_name: 'Store B Helper',
      seo_title_separator: '-',
    });
    expect(result.current.edited).toBe(false);
    expect(result.current.errors).toEqual({});
    expect(result.current.getRevision()).toBe(0);
  });
});
