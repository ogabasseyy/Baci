import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CampaignListCard,
  CustomCampaignFormCard,
} from './email-campaign-sections';

describe('email-campaign-sections', () => {
  it('renders the custom campaign form and empty campaign list state', () => {
    render(
      <>
        <CustomCampaignFormCard
          name=""
          subject=""
          segment="all_active"
          textBody=""
          busy={false}
          onNameChange={vi.fn()}
          onSubjectChange={vi.fn()}
          onSegmentChange={vi.fn()}
          onTextBodyChange={vi.fn()}
          onSubmit={vi.fn()}
        />
        <CampaignListCard
          campaigns={[]}
          testEmails={{}}
          busyKey={null}
          onTestEmailChange={vi.fn()}
          onSend={vi.fn()}
        />
      </>
    );

    expect(screen.getByText('Create Custom Campaign')).toBeInTheDocument();
    expect(screen.getByText(/No email campaigns yet/)).toBeInTheDocument();
  });
});
