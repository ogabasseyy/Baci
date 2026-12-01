import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

const BASE64URL =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeBitFields(fields: [value: number, width: number][]): string {
  let bits = '';
  for (const [value, width] of fields) {
    bits += value.toString(2).padStart(width, '0');
  }
  while (bits.length % 6 !== 0) {
    bits += '0';
  }
  let encoded = '';
  for (let i = 0; i < bits.length; i += 6) {
    encoded += BASE64URL[Number.parseInt(bits.slice(i, i + 6), 2)];
  }
  return encoded;
}

type GppDecodeState = 'OPTED_OUT' | 'CONSENTED' | 'NOT_APPLICABLE' | 'CORRUPT';

function readGppBits(
  payload: string,
  bitOffset: number,
  bitCount: number
): number {
  let value = 0;
  for (let i = 0; i < bitCount; i += 1) {
    const bitIndex = bitOffset + i;
    const charIndex = Math.floor(bitIndex / 6);
    if (charIndex >= payload.length) return -1;
    const sextet = BASE64URL.indexOf(payload[charIndex] ?? '');
    if (sextet < 0) return -1;
    const bit = (sextet >> (5 - (bitIndex % 6))) & 1;
    value = (value << 1) | bit;
  }
  return value;
}

function decodeUsGppOptOut(
  gppString: string | undefined,
  sids: number[]
): GppDecodeState {
  if (!gppString) return 'NOT_APPLICABLE';
  const sections = gppString.split('~');
  if (sections.length <= 1) return 'CORRUPT';
  let sawExplicitConsent = false;
  let sawCorruptPayload = false;

  for (let idx = 0; idx < sids.length; idx += 1) {
    const sid = sids[idx];
    let bitOffsets: number[] = [];
    if (sid === 7) {
      bitOffsets = [18, 20, 22];
    } else if (
      [8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23].includes(sid)
    ) {
      bitOffsets = [12, 14];
    } else if (sid === 11 || sid === 18) {
      bitOffsets = [14, 16];
    } else if ([24, 25, 26, 27].includes(sid)) {
      bitOffsets = [16, 18];
    }
    if (bitOffsets.length === 0) continue;
    if (idx + 1 >= sections.length) {
      sawCorruptPayload = true;
      continue;
    }
    const payload = sections[idx + 1]?.split('.')[0] ?? '';
    if (!payload) {
      sawCorruptPayload = true;
      continue;
    }
    for (const offset of bitOffsets) {
      const choice = readGppBits(payload, offset, 2);
      if (choice === 1) return 'OPTED_OUT';
      if (choice === 2) sawExplicitConsent = true;
      else if (choice !== 0) sawCorruptPayload = true;
    }
  }
  if (sawCorruptPayload) return 'CORRUPT';
  return sawExplicitConsent ? 'CONSENTED' : 'NOT_APPLICABLE';
}

function resolveUsPrivacyOptOutReference(
  entries: Record<string, unknown>
): boolean | null {
  let explicitRdpDisabled = false;
  const rdp = entries.gad_rdp;
  if (typeof rdp === 'boolean') {
    if (rdp) return true;
    explicitRdpDisabled = true;
  } else if (typeof rdp === 'number') {
    if (rdp === 1) return true;
    if (rdp === 0) explicitRdpDisabled = true;
  } else if (typeof rdp === 'string') {
    if (rdp === '1' || rdp.toLowerCase() === 'true') return true;
    if (rdp === '0' || rdp.toLowerCase() === 'false') {
      explicitRdpDisabled = true;
    }
  }

  const usPrivacy =
    typeof entries.IABUSPrivacy_String === 'string'
      ? entries.IABUSPrivacy_String
      : undefined;
  if (usPrivacy && usPrivacy.length >= 3) {
    const flag = usPrivacy[2];
    if (flag === 'Y' || flag === 'y') return true;
    if (flag === 'N' || flag === 'n') return false;
  }

  const gppSid =
    typeof entries.IABGPP_GppSID === 'string' ? entries.IABGPP_GppSID : null;
  if (!gppSid) {
    return explicitRdpDisabled ? false : null;
  }
  const sids = gppSid
    .split('_')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((num) => !Number.isNaN(num));
  if (!sids.some((sid) => sid >= 7 && sid <= 27)) {
    return explicitRdpDisabled ? false : null;
  }

  const adPersonalization =
    typeof entries.UMP_CoMoAdPersonalizationPurposeConsentStatus === 'number'
      ? entries.UMP_CoMoAdPersonalizationPurposeConsentStatus
      : undefined;
  const adUserData =
    typeof entries.UMP_CoMoAdUserDataPurposeConsentStatus === 'number'
      ? entries.UMP_CoMoAdUserDataPurposeConsentStatus
      : undefined;
  if (adPersonalization === 2 || adUserData === 2) return true;

  const gppState = decodeUsGppOptOut(
    typeof entries.IABGPP_HDR_GppString === 'string'
      ? entries.IABGPP_HDR_GppString
      : undefined,
    sids
  );
  if (gppState === 'OPTED_OUT') return true;
  if (gppState === 'CONSENTED') return false;
  if (gppState === 'CORRUPT') return null;
  if (
    adPersonalization === 1 &&
    (adUserData === undefined || adUserData === 1)
  ) {
    return false;
  }
  return explicitRdpDisabled ? false : null;
}

interface PrivacyCase {
  name: string;
  entries: Record<string, string | number | boolean>;
  expected: boolean | null;
}

const USNAT_V1_LIMIT_NOTICE_CONSENTED = encodeBitFields([
  [1, 6], // Version = 1 (bits 0..5)
  [1, 2], // SharingNotice (6..7)
  [1, 2], // SaleOptOutNotice (8..9)
  [1, 2], // SharingOptOutNotice (10..11)
  [1, 2], // TargetedAdvertisingOptOutNotice (12..13)
  [1, 2], // SensitiveDataProcessingOptOutNotice (14..15)
  [1, 2], // SensitiveDataLimitUseNotice = 1 at bits 16..17 (must NOT be misread as SaleOptOut)
  [2, 2], // SaleOptOut = 2 (did not opt out) at bits 18..19
  [2, 2], // SharingOptOut = 2 at bits 20..21
  [2, 2], // TargetedAdvertisingOptOut = 2 at bits 22..23
]);

const USNAT_V1_TARGETED_ADS_OPT_OUT = encodeBitFields([
  [1, 6], // Version = 1
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [2, 2], // SensitiveDataLimitUseNotice = 2 at bits 16..17
  [2, 2], // SaleOptOut = 2 at bits 18..19
  [2, 2], // SharingOptOut = 2 at bits 20..21
  [1, 2], // TargetedAdvertisingOptOut = 1 (opted out) at bits 22..23
]);

const USNAT_V2_SALE_OPT_OUT = encodeBitFields([
  [2, 6], // Version = 2
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2],
  [1, 2], // SaleOptOut = 1 (opted out) at bits 18..19
  [2, 2],
  [2, 2],
]);

const USVA_TARGETED_OPT_OUT = encodeBitFields([
  [1, 6], // Version = 1 (0..5)
  [1, 2], // SharingNotice (6..7)
  [1, 2], // SaleOptOutNotice (8..9)
  [1, 2], // TargetedAdvertisingOptOutNotice (10..11)
  [2, 2], // SaleOptOut = 2 (12..13)
  [1, 2], // TargetedAdvertisingOptOut = 1 (14..15)
]);

const USUT_SALE_OPT_OUT = encodeBitFields([
  [1, 6], // Version = 1 (0..5)
  [1, 2], // SharingNotice (6..7)
  [1, 2], // SaleOptOutNotice (8..9)
  [1, 2], // TargetedAdvertisingOptOutNotice (10..11)
  [1, 2], // SensitiveDataProcessingOptOutNotice (12..13)
  [1, 2], // SaleOptOut = 1 (14..15)
  [2, 2], // TargetedAdvertisingOptOut = 2 (16..17)
]);

const USMD_TARGETED_OPT_OUT = encodeBitFields([
  [1, 6], // MspaVersion = 1 (0..5)
  [1, 2], // MspaCoveredTransaction (6..7)
  [1, 2], // MspaMode (8..9)
  [1, 2], // ProcessingNotice (10..11)
  [1, 2], // SaleOptOutNotice (12..13)
  [1, 2], // TargetedAdvertisingOptOutNotice (14..15)
  [2, 2], // SaleOptOut = 2 (16..17)
  [1, 2], // TargetedAdvertisingOptOut = 1 (18..19)
]);

const PRIVACY_CASES: PrivacyCase[] = [
  {
    name: 'gad_rdp numeric opt-out overrides everything',
    entries: { gad_rdp: 1, IABUSPrivacy_String: '1YNN' },
    expected: true,
  },
  {
    name: 'IABUSPrivacy_String opt-out',
    entries: { IABUSPrivacy_String: '1YYN' },
    expected: true,
  },
  {
    name: 'IABUSPrivacy_String explicit consent',
    entries: { IABUSPrivacy_String: '1YNN' },
    expected: false,
  },
  {
    name: 'USNat v1 does not mistake SensitiveDataLimitUseNotice=1 for opt-out',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `DBABLA~${USNAT_V1_LIMIT_NOTICE_CONSENTED}.YAAA`,
    },
    expected: false,
  },
  {
    name: 'USNat v1 detects TargetedAdvertisingOptOut=1 at bit 22',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `DBABLA~${USNAT_V1_TARGETED_ADS_OPT_OUT}`,
    },
    expected: true,
  },
  {
    name: 'USNat v2 detects SaleOptOut=1 at bit 18',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: `DBABLA~${USNAT_V2_SALE_OPT_OUT}`,
    },
    expected: true,
  },
  {
    name: 'Multi-section GppSID maps sections[idx + 1] accurately',
    entries: {
      IABGPP_GppSID: '2_9',
      IABGPP_HDR_GppString: `DBACNYA~CPXxRfAPXxRfA~${USVA_TARGETED_OPT_OUT}`,
    },
    expected: true,
  },
  {
    name: 'Utah (SID 11) reads offsets [14, 16]',
    entries: {
      IABGPP_GppSID: '11',
      IABGPP_HDR_GppString: `DBABFg~${USUT_SALE_OPT_OUT}`,
    },
    expected: true,
  },
  {
    name: 'Maryland (SID 24) reads MSPA-prefixed offsets [16, 18]',
    entries: {
      IABGPP_GppSID: '24',
      IABGPP_HDR_GppString: `DBABjw~${USMD_TARGETED_OPT_OUT}`,
    },
    expected: true,
  },
  {
    name: 'Truncated GPP payload returns null instead of misreading CoMo=1 as consent',
    entries: {
      IABGPP_GppSID: '7',
      IABGPP_HDR_GppString: 'DBABLA~AA',
      UMP_CoMoAdPersonalizationPurposeConsentStatus: 1,
    },
    expected: null,
  },
  {
    name: 'Non-US GPP section returns null when no RDP flag is set',
    entries: {
      IABGPP_GppSID: '2',
      IABGPP_HDR_GppString: 'DBABMA~CPXxRfAPXxRfA',
    },
    expected: null,
  },
];

describe('Baci AdMob mediation US-state privacy decoder', () => {
  it('evaluates all GPP and USPrivacy vectors accurately in the reference spec', () => {
    for (const testCase of PRIVACY_CASES) {
      expect(resolveUsPrivacyOptOutReference(testCase.entries)).toBe(
        testCase.expected
      );
    }
  });

  it('keeps Kotlin and Swift section bit-offset tables and corrupt-payload guards aligned', () => {
    const ktSource = readFileSync(
      path.resolve(__dirname, 'baci-admob-mediation.kt'),
      'utf8'
    );
    const swiftSource = readFileSync(
      path.resolve(__dirname, 'baci-admob-mediation.swift'),
      'utf8'
    );

    expect(ktSource).toContain('7 -> listOf(18, 20, 22)');
    expect(swiftSource).toContain('bitOffsets = [18, 20, 22]');
    expect(ktSource).toContain(
      '8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23 -> listOf(12, 14)'
    );
    expect(swiftSource).toContain(
      'case 8, 9, 10, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23:'
    );
    expect(ktSource).toContain('11, 18 -> listOf(14, 16)');
    expect(swiftSource).toContain('case 11, 18:');
    expect(ktSource).toContain('24, 25, 26, 27 -> listOf(16, 18)');
    expect(swiftSource).toContain('case 24, 25, 26, 27:');
    expect(ktSource).toContain('BaciGppDecodeState.CORRUPT -> null');
    expect(swiftSource).toContain('case .corrupt:\n    return nil');
  });

  const maybeIt = process.platform === 'darwin' ? it : it.skip;
  maybeIt(
    'compiles and executes baci-admob-mediation.swift against all vectors via swiftc',
    () => {
      const swiftTemplate = readFileSync(
        path.resolve(__dirname, 'baci-admob-mediation.swift'),
        'utf8'
      )
        // Strip UIKit-dependent notification observer setup so the pure Foundation
        // UserDefaults + GPP decoder compiles standalone with macOS swiftc.
        .replace(
          /private func configureBaciAdMobMediationTracking\(\)[\s\S]*?private enum BaciGppDecodeState/,
          'private enum BaciGppDecodeState'
        );

      const harness = `import Foundation

${swiftTemplate}

struct CaseInput: Decodable {
  let name: String
  let entries: [String: AnyCodable]
}

struct AnyCodable: Decodable {
  let value: Any
  init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if let b = try? container.decode(Bool.self) { value = b; return }
    if let i = try? container.decode(Int.self) { value = i; return }
    if let s = try? container.decode(String.self) { value = s; return }
    throw DecodingError.dataCorruptedError(in: container, debugDescription: "Unsupported")
  }
}

let casesData = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let cases = try JSONDecoder().decode([CaseInput].self, from: casesData)
var results: [String: String] = [:]

for item in cases {
  let suiteName = "com.ogabassey.test.\\(UUID().uuidString)"
  let defaults = UserDefaults(suiteName: suiteName)!
  defaults.removePersistentDomain(forName: suiteName)
  for (k, v) in item.entries {
    defaults.set(v.value, forKey: k)
  }
  let resolved = resolveBaciUsPrivacyOptOut(defaults: defaults)
  results[item.name] = resolved.map { $0 ? "true" : "false" } ?? "null"
  defaults.removePersistentDomain(forName: suiteName)
}

let output = try JSONSerialization.data(withJSONObject: results, options: [.sortedKeys])
print(String(data: output, encoding: .utf8)!)
`;

      const tempDir = mkdtempSync(path.join(os.tmpdir(), 'baci-gpp-swift-'));
      try {
        const swiftFile = path.join(tempDir, 'harness.swift');
        const binFile = path.join(tempDir, 'harness');
        const jsonFile = path.join(tempDir, 'cases.json');
        writeFileSync(swiftFile, harness);
        writeFileSync(
          jsonFile,
          JSON.stringify(
            PRIVACY_CASES.map(({ name, entries }) => ({ name, entries }))
          )
        );
        execFileSync('swiftc', [swiftFile, '-o', binFile], { stdio: 'pipe' });
        const stdout = execFileSync(binFile, [jsonFile], {
          encoding: 'utf8',
        }).trim();
        const actual = JSON.parse(stdout) as Record<string, string>;

        for (const testCase of PRIVACY_CASES) {
          expect(actual[testCase.name]).toBe(String(testCase.expected));
        }
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }
  );
});
