import { afterEach, describe, expect, it } from 'vitest';
import {
  getAwsSesConfig,
  getEmailCampaignWorkerBatchSize,
  getEmailCampaignWorkerMaxBatches,
  getEmailCampaignWorkerPaceMs,
  getEmailCampaignWorkerTriggerSecret,
  getEmailCampaignWorkerTriggerUrl,
} from './config';

describe('aws-ses config', () => {
  const snapshot = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in snapshot)) delete process.env[key];
    }
    Object.assign(process.env, snapshot);
  });

  it('defaults region to eu-west-1 and marks configured when keys are present', () => {
    delete process.env.AWS_SES_REGION;
    process.env.AWS_SES_ACCESS_KEY_ID = 'AKIA_TEST';
    process.env.AWS_SES_SECRET_ACCESS_KEY = 'secret_test';
    const cfg = getAwsSesConfig();
    expect(cfg.region).toBe('eu-west-1');
    expect(cfg.configured).toBe(true);
  });

  it('validates worker trigger URL and clamps batch/pace/maxBatches defaults', () => {
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL =
      'https://worker.usebaci.com/run';
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET = 'sec';
    process.env.EMAIL_CAMPAIGN_WORKER_BATCH_SIZE = '150';
    process.env.EMAIL_CAMPAIGN_WORKER_PACE_MS = '250';
    process.env.EMAIL_CAMPAIGN_WORKER_MAX_BATCHES = '5';
    expect(getEmailCampaignWorkerTriggerUrl()).toBe(
      'https://worker.usebaci.com/run'
    );
    expect(getEmailCampaignWorkerTriggerSecret()).toBe('sec');
    expect(getEmailCampaignWorkerBatchSize()).toBe(150);
    expect(getEmailCampaignWorkerPaceMs()).toBe(250);
    expect(getEmailCampaignWorkerMaxBatches()).toBe(5);

    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL = 'http://evil.example.com';
    expect(getEmailCampaignWorkerTriggerUrl()).toBeUndefined();
  });
});
