import { describe, expect, it } from 'vitest';
import { createOgabasseyStorefrontManifest } from '../benchmark/ogabassey-catalog-fixture';
import {
  buildContentSecurityPolicyHeader,
  summarizeCspGovernance,
} from './csp-header';

describe('csp-header', () => {
  it('enforces form-action none, base-uri none, object-src none, and isolates composable vs full-code frame-ancestors', () => {
    const fullCode = createOgabasseyStorefrontManifest();
    fullCode.hostOrigin = 'https://ogabassey.mybaci.store';
    const fullCsp = buildContentSecurityPolicyHeader(fullCode);
    expect(fullCsp).toContain("default-src 'none'");
    expect(fullCsp).not.toContain('sandbox allow-scripts');
    expect(fullCsp).not.toContain("connect-src 'self'");
    expect(fullCsp).toContain('https://ogabassey.mybaci.store/_baci/catalog');
    expect(fullCsp).not.toContain('https://ogabassey.usebaci.com');
    expect(fullCsp).toContain("form-action 'none'");
    expect(fullCsp).toContain("base-uri 'none'");
    expect(fullCsp).toContain("object-src 'none'");
    expect(fullCsp).toContain("frame-src 'none'");
    expect(fullCsp).toContain("worker-src 'none'");
    expect(fullCsp).toContain("webrtc 'block'");
    expect(fullCsp).toContain('frame-ancestors https://usebaci.com;');

    const composable = createOgabasseyStorefrontManifest();
    composable.mode = 'composable';
    composable.hostOrigin = 'https://shop.ogabassey.com';
    const compCsp = buildContentSecurityPolicyHeader(composable);
    expect(compCsp).toContain('sandbox allow-scripts;');
    expect(compCsp).toContain(
      'frame-ancestors https://usebaci.com https://ogabassey.usebaci.com https://ogabassey.mybaci.store https://shop.ogabassey.com;'
    );
  });

  it('classifies vetted vs unvetted CSP origins across directives', () => {
    const summary = summarizeCspGovernance({
      scriptOrigins: ['https://www.googletagmanager.com'],
      connectOrigins: ['https://custom.analytics.example'],
      imgOrigins: ['https://cdn.usebaci.com'],
    });
    expect(summary.vettedOrigins).toEqual([
      'https://cdn.usebaci.com',
      'https://www.googletagmanager.com',
    ]);
    expect(summary.unvettedOrigins).toEqual([
      'https://custom.analytics.example',
    ]);

    const unvettedScriptManifest = createOgabasseyStorefrontManifest();
    unvettedScriptManifest.cspAllowlist.scriptOrigins = [
      'https://attacker.example',
    ];
    expect(() =>
      buildContentSecurityPolicyHeader(unvettedScriptManifest)
    ).toThrow(/Unvetted CSP origins denied/);

    const unvettedConnectManifest = createOgabasseyStorefrontManifest();
    unvettedConnectManifest.cspAllowlist.connectOrigins = [
      'https://exfil.example',
    ];
    expect(() =>
      buildContentSecurityPolicyHeader(unvettedConnectManifest)
    ).toThrow(/Unvetted CSP origins denied/);
  });
});
