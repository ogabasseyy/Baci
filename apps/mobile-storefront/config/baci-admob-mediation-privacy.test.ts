import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import {
  executeKotlinDecoderVectors,
  executeSwiftDecoderVectors,
  findGradleKotlinJars,
  hasCommand,
  type PrivacyVector,
} from './baci-admob-mediation-privacy-test-harness';

const BASE64URL =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeBitString(bits: string): string {
  let padded = bits;
  while (padded.length % 6 !== 0) padded += '0';
  let encoded = '';
  for (let i = 0; i < padded.length; i += 6) {
    encoded += BASE64URL[Number.parseInt(padded.slice(i, i + 6), 2)];
  }
  return encoded;
}

function encodeFields(fields: [value: number, width: number][]): string {
  return encodeBitString(
    fields.map(([val, width]) => val.toString(2).padStart(width, '0')).join('')
  );
}

function encodeFibonacciInt(n: number): string {
  if (n === 1) return '11';
  const fibs = [1, 2];
  while ((fibs[fibs.length - 1] ?? 0) + (fibs[fibs.length - 2] ?? 0) <= n) {
    fibs.push((fibs[fibs.length - 1] ?? 0) + (fibs[fibs.length - 2] ?? 0));
  }
  let rem = n;
  const bits = new Array<string>(fibs.length).fill('0');
  for (let i = fibs.length - 1; i >= 0; i -= 1) {
    const f = fibs[i] ?? 0;
    if (f <= rem) {
      bits[i] = '1';
      rem -= f;
    }
  }
  return `${bits.join('')}1`;
}

function encodeFibonacciRange(ids: number[]): string {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  let bits = sorted.length.toString(2).padStart(12, '0');
  let offset = 0;
  for (const id of sorted) {
    bits += `0${encodeFibonacciInt(id - offset)}`;
    offset = id;
  }
  return bits;
}

function encodeGppHeader(sectionIds: number[]): string {
  return encodeBitString(`000011000001${encodeFibonacciRange(sectionIds)}`);
}

function encodeSectionHeader(
  sectionId: number,
  version: number,
  subSectionIds: number[]
): string {
  return encodeBitString(
    `${sectionId.toString(2).padStart(6, '0')}${version
      .toString(2)
      .padStart(6, '0')}${encodeFibonacciRange(subSectionIds)}`
  );
}

function encodeGpcSubsection(gpcEnabled: boolean): string {
  return encodeFields([
    [1, 2],
    [gpcEnabled ? 1 : 0, 1],
  ]);
}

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
  [2, 2], // SaleOptOut = 2 at bits 12..13
  [2, 2], // SharingOptOut = 2 at bits 14..15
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
  it('uses PreferenceManager.getDefaultSharedPreferences on Android', () => {
    const ktSource = readFileSync(
      path.resolve(__dirname, 'baci-admob-mediation.kt'),
      'utf8'
    );
    expect(ktSource).toContain(
      'android.preference.PreferenceManager.getDefaultSharedPreferences(app)'
    );
  });

  const canRunSwift = hasCommand('swiftc');
  (canRunSwift ? it : it.skip)(
    'compiles and executes baci-admob-mediation.swift against all vectors',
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
    'compiles and executes baci-admob-mediation.kt against all vectors on the JVM',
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
