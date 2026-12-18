import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import {
  encodeFields,
  encodeGpcSubsection,
  encodeGppHeader,
  encodeSectionHeader,
  executeKotlinDecoderVectors,
  executeSwiftDecoderVectors,
  findGradleKotlinJars,
  hasCommand,
  type PrivacyVector,
} from './baci-admob-mediation-privacy-test-harness';

const USNAT_V1_CONSENTED = encodeFields([
  [1, 6],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2], // SensitiveDataLimitUseNotice = 1 at bits 16..17
  [2, 2],
  [2, 2],
  [2, 2],
]);

const USNAT_V1_TARGETED_OPT_OUT = encodeFields([
  [1, 6],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [2, 2],
  [2, 2],
  [2, 2],
  [1, 2], // TargetedAdvertisingOptOut = 1 at bits 22..23
]);

const USCA_CONSENTED = encodeFields([
  [1, 6],
  [1, 2],
  [1, 2],
  [1, 2],
  [2, 2],
  [2, 2],
]);

const USVA_OPT_OUT = encodeFields([
  [1, 6],
  [1, 2],
  [1, 2],
  [1, 2],
  [2, 2],
  [1, 2],
]);

const USVA_OPT_OUT_WITH_RESERVED_SIBLING = encodeFields([
  [1, 6],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2], // SaleOptOut = 1 (readable opt-out)
  [3, 2], // TargetedAdvertisingOptOut = 3 (reserved/corrupt sibling value)
]);

const USNAT_V3_HEADER_WITH_GPC = encodeSectionHeader(7, 3, [1]);
const USNAT_V3_CORE_CONSENTED = encodeFields([
  [5, 6],
  [1, 2],
  [2, 2],
  [42, 14],
]);
const USNAT_V3_CORE_OPT_OUT = encodeFields([
  [5, 6],
  [1, 2],
  [1, 2],
  [42, 14],
]);

const USMD_HEADER_V1 = encodeSectionHeader(24, 1, [1]);
const USMD_CORE_OPT_OUT = encodeFields([
  [0, 6],
  [2, 2],
  [0, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [2, 2],
  [1, 2],
]);

const PRIVACY_VECTORS: PrivacyVector[] = [
  {
    name: 'gad_rdp=1 overrides consent',
    entries: { gad_rdp: 1, IABUSPrivacy_String: '1YNN' },
    expected: 'true',
  },
  {
    name: 'Current GPP opt-out overrides stale IABUSPrivacy_String=1YNN',
    entries: {
      IABUSPrivacy_String: '1YNN',
      IABGPP_GppSID: '9',
      IABGPP_HDR_GppString: `${encodeGppHeader([9])}~${USVA_OPT_OUT}`,
    },
    expected: 'true',
  },
  {
    name: 'Header section table maps SID 9 to sections[2] when SID 2 is not in GppSID',
    entries: {
      IABGPP_GppSID: '9',
      IABGPP_HDR_GppString: `${encodeGppHeader([2, 9])}~BBBBBB~${USVA_OPT_OUT}`,
    },
    expected: 'true',
  },
  {
    name: 'California (SID 8) GPC=1 subsection overrides Core did-not-opt-out',
    entries: {
      IABGPP_GppSID: '8',
      IABGPP_HDR_GppString: `${encodeGppHeader([8])}~${USCA_CONSENTED}.${encodeGpcSubsection(true)}`,
    },
    expected: 'true',
  },
  {
    name: 'California (SID 8) GPC=0 subsection preserves Core did-not-opt-out',
    entries: {
      IABGPP_GppSID: '8',
      IABGPP_HDR_GppString: `${encodeGppHeader([8])}~${USCA_CONSENTED}.${encodeGpcSubsection(false)}`,
    },
    expected: 'false',
  },
  {
    name: 'Readable SaleOptOut=1 is preserved even when sibling field has reserved value 3',
    entries: {
      IABGPP_GppSID: '9',
      IABGPP_HDR_GppString: `${encodeGppHeader([9])}~${USVA_OPT_OUT_WITH_RESERVED_SIBLING}`,
    },
    expected: 'true',
  },
  {
    name: 'USNat v1 ignores SensitiveDataLimitUseNotice=1 at bit 16',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~${USNAT_V1_CONSENTED}.${encodeGpcSubsection(false)}`,
    },
    expected: 'false',
  },
  {
    name: 'USNat v1 detects TargetedAdvertisingOptOut=1 at bit 22',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~${USNAT_V1_TARGETED_OPT_OUT}`,
    },
    expected: 'true',
  },
  {
    name: 'USNat v3 decodes SectionHeader + MspaOptOut=2 + GPC=0 as false',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~${USNAT_V3_HEADER_WITH_GPC}.${USNAT_V3_CORE_CONSENTED}.${encodeGpcSubsection(false)}`,
    },
    expected: 'false',
  },
  {
    name: 'USNat v3 decodes SectionHeader + MspaOptOut=1 as true',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~${USNAT_V3_HEADER_WITH_GPC}.${USNAT_V3_CORE_OPT_OUT}.${encodeGpcSubsection(false)}`,
    },
    expected: 'true',
  },
  {
    name: 'USNat v3 rejects malformed GPC subsection (SubsectionType=0) before accepting consent',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~${USNAT_V3_HEADER_WITH_GPC}.${USNAT_V3_CORE_CONSENTED}.A`,
    },
    expected: 'null',
  },
  {
    name: 'Maryland v1 SectionHeader + Core TargetedAdvertisingOptOut=1 resolves true',
    entries: {
      IABGPP_GppSID: '24',
      IABGPP_HDR_GppString: `${encodeGppHeader([24])}~${USMD_HEADER_V1}.${USMD_CORE_OPT_OUT}.${encodeGpcSubsection(false)}`,
    },
    expected: 'true',
  },
  {
    name: 'Truncated GPP payload returns null instead of falling back to CoMo=1 or stale USPrivacy',
    entries: {
      IABUSPrivacy_String: '1YNN',
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `${encodeGppHeader([7])}~AA`,
      UMP_CoMoAdPersonalizationPurposeConsentStatus: 1,
    },
    expected: 'null',
  },
  {
    name: 'Legacy IABUSPrivacy_String fallback applies when no US GPP SID is active',
    entries: {
      IABUSPrivacy_String: '1YYN',
      IABGPP_GppSID: '2',
      IABGPP_HDR_GppString: `${encodeGppHeader([2])}~CPXxRfAPXxRfA`,
    },
    expected: 'true',
  },
];

describe('Baci AdMob mediation native US-state privacy decoders', () => {
  it('reads Android UMP default SharedPreferences without deprecated PreferenceManager', () => {
    const ktSource = readFileSync(
      path.resolve(__dirname, 'admob-mediation/BaciAdMobMediationPrivacy.kt'),
      'utf8'
    );
    const expectedPrefExpr = [
      'app.getSharedPreferences("',
      '$',
      '{app.packageName}_preferences", Context.MODE_PRIVATE)',
    ].join('');
    expect(ktSource).toContain(expectedPrefExpr);
    expect(ktSource).not.toContain('android.preference.PreferenceManager');
  });

  const canRunSwift = hasCommand('swiftc');
  (canRunSwift ? it : it.skip)(
    'compiles and executes BaciAdMobGppDecoder.swift against all vectors',
    () => {
      const actual = executeSwiftDecoderVectors(PRIVACY_VECTORS);
      for (const c of PRIVACY_VECTORS) {
        expect(`${c.name}: ${actual[c.name]}`).toBe(`${c.name}: ${c.expected}`);
      }
    }
  );

  const hasKotlinc = hasCommand('kotlinc');
  const gradleJars = !hasKotlinc ? findGradleKotlinJars() : null;
  const canRunKotlin =
    hasCommand('java') && (hasKotlinc || gradleJars !== null);
  (canRunKotlin ? it : it.skip)(
    'compiles and executes BaciAdMobGppDecoder.kt against all vectors on the JVM',
    () => {
      const actual = executeKotlinDecoderVectors(
        PRIVACY_VECTORS,
        hasKotlinc,
        gradleJars
      );
      for (const c of PRIVACY_VECTORS) {
        expect(`${c.name}: ${actual[c.name]}`).toBe(`${c.name}: ${c.expected}`);
      }
    }
  );
});
