import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CampaignListCard,
  CustomCampaignFormCard,
} from './email-campaign-sections';

describe('email-campaign-sections', () => {
  it('shows complaints and estimated SES usage for the campaign', () => {
    render(
      <CampaignListCard
        campaigns={[
          {
            id: 'one',
            name: 'Welcome',
            subject: 'Offer',
            segment: 'all_active',
            status: 'sent',
            total_recipients: 10000,
            sent_count: 10000,
            delivered_count: 9800,
            complaint_count: 2,
            bounce_count: 30,
          },
        ]}
        testEmails={{}}
        busy={false}
        onTestEmailChange={vi.fn()}
        onSend={vi.fn()}
      />
    );
    expect(screen.getByText(/Estimated SES usage.*1.05/)).toBeInTheDocument();
    expect(screen.getByText(/Complaints: 2/)).toBeInTheDocument();
  });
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
          busy={false}
          onTestEmailChange={vi.fn()}
          onSend={vi.fn()}
        />
      </>
    );

    expect(screen.getByText('Create Custom Campaign')).toBeInTheDocument();
    expect(screen.getByText(/No email campaigns yet/)).toBeInTheDocument();
  });
});
