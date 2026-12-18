import './editor-test-setup';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TemplateStatus } from './TemplateStatus';

it('shows loading then the failed request and clears stale errors', () => {
  const view = render(<TemplateStatus configError={null} isLoadingConfig />);
  expect(screen.getByText('loading skeleton')).toBeTruthy();
  view.rerender(
    <TemplateStatus
      configError={{ message: 'Offline' }}
      isLoadingConfig={false}
    />
  );
  expect(screen.getByText('Offline')).toBeTruthy();
  view.rerender(<TemplateStatus configError={null} isLoadingConfig={false} />);
  expect(screen.queryByText('Offline')).toBeNull();
});
