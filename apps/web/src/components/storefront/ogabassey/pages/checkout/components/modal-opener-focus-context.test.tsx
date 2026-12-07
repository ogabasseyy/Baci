import { render, screen } from '@testing-library/react';
import { createRef, useContext } from 'react';
import { describe, expect, it } from 'vitest';
import { ModalOpenerFocusContext } from './modal-opener-focus-context';

function ContextConsumer() {
  const openerRef = useContext(ModalOpenerFocusContext);
  return <span>{openerRef === null ? 'no-provider' : openerRef.current?.id ?? 'empty'}</span>;
}

describe('ModalOpenerFocusContext', () => {
  it('defaults to null without a provider and propagates the shared opener ref inside one', () => {
    render(<ContextConsumer />);
    expect(screen.getByText('no-provider')).toBeInTheDocument();

    const button = document.createElement('button');
    button.id = 'checkout-submit-trigger';
    const openerRef = createRef<HTMLElement>();
    openerRef.current = button;

    render(
      <ModalOpenerFocusContext.Provider value={openerRef}>
        <ContextConsumer />
      </ModalOpenerFocusContext.Provider>
    );
    expect(screen.getByText('checkout-submit-trigger')).toBeInTheDocument();
  });
});
