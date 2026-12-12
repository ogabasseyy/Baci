import { fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { OgabasseyPdpCriticalVariantSelectors } from './critical-variant-selectors.client';
import { variants } from './critical-variant-selectors.client.test-fixtures';

it('applies a pre-hydration choice once and releases the picker to React', async () => {
  const select = vi.fn();
  const picker = (
    <OgabasseyPdpCriticalVariantSelectors
      onAttributeSelection={select}
      renderableVariantAxes={['storage']}
      selectedAttributes={{ storage: '128GB' }}
      variants={variants}
    />
  );
  const container = document.createElement('div');
  document.body.append(container);
  container.innerHTML = renderToString(picker);
  const script = container.querySelector('script');
  expect(script).toBeTruthy();
  const currentScript = vi
    .spyOn(document, 'currentScript', 'get')
    .mockReturnValue(script);
  try {
    window.eval(script?.textContent ?? '');
  } finally {
    currentScript.mockRestore();
  }
  const [first, second] = container.querySelectorAll('button');
  // React can intercept discrete events on document during hydration.
  const intercept = (event: Event) => event.stopPropagation();
  document.addEventListener('click', intercept, true);
  try {
    second.click();
  } finally {
    document.removeEventListener('click', intercept, true);
  }
  expect(select).not.toHaveBeenCalled();
  const root = hydrateRoot(container, picker);
  try {
    await vi.waitFor(() =>
      expect(select).toHaveBeenCalledWith('storage', '256GB')
    );
    first.click();
    expect(select).toHaveBeenCalledTimes(2);
    expect(select).toHaveBeenLastCalledWith('storage', '128GB');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('renders selectable variant axes and reports option clicks', () => {
  const onAttributeSelection = vi.fn();

  render(
    <OgabasseyPdpCriticalVariantSelectors
      onAttributeSelection={onAttributeSelection}
      renderableVariantAxes={['storage', 'ram']}
      selectedAttributes={{ ram: '4GB', storage: '128GB' }}
      variants={variants}
    />
  );

  expect(
    screen.queryByText('Choose options below before checkout.')
  ).toBeNull();
  expect(screen.getByText('Storage:')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /select 128gb storage/i })
  ).toHaveAttribute('aria-pressed', 'true');
  expect(
    screen.getByRole('button', { name: /select 256gb storage/i })
  ).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(
    screen.getByRole('button', { name: /select 256gb storage/i })
  );

  expect(onAttributeSelection).toHaveBeenCalledWith('storage', '256GB');
});
