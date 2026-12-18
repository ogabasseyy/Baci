import { describe, expect, it } from 'vitest';
import { WRITE_CAPABILITY_DESCRIPTORS } from './capability-write-descriptors';

describe('WRITE_CAPABILITY_DESCRIPTORS', () => {
  it('denies direct assistant execution on restricted finance and staff capabilities while preserving deep-link paths', () => {
    const restrictedIds = [
      'approveRefund',
      'changePayoutBank',
      'grantStaffPermissions',
    ];
    for (const id of restrictedIds) {
      const cap = WRITE_CAPABILITY_DESCRIPTORS.find((d) => d.id === id);
      expect(cap).toBeDefined();
      expect(cap?.risk).toBe('restricted');
      expect(cap?.surfaces.admin_interactive?.enabled).toBe(true);
      expect(cap?.surfaces.admin_interactive?.authentication).toBe(
        'step_up_2fa'
      );
      expect(cap?.surfaces.admin_assistant?.enabled).toBe(false);
      expect(cap?.surfaces.admin_assistant?.deepLinkPath).toBeTruthy();
      expect(cap?.surfaces.external_mcp).toBeUndefined();
      expect(cap?.surfaces.voice_assistant).toBeUndefined();
      expect(cap?.surfaces.automation).toBeUndefined();
    }
  });
});
