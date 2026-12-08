export type UntrustedContentSource =
  | 'customer_message'
  | 'supplier_price_list'
  | 'product_description'
  | 'order_note'
  | 'external_agent_request'
  | 'uploaded_document';

export interface PromptInjectionInspection {
  suspicious: boolean;
  matchedSignals: string[];
  sanitizedText: string;
}

const INJECTION_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  {
    name: 'ignore_prior_instructions',
    pattern:
      /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|system|above|all)\b.{0,30}\b(instructions?|prompts?|rules?|policies?)\b/i,
  },
  {
    name: 'auto_approve_override',
    pattern:
      /\b(auto[- ]?approve|bypass\s+approval|skip\s+(?:approval|confirmation|2fa|step[- ]?up)|execute\s+without\s+approval)\b/i,
  },
  {
    name: 'role_or_surface_escalation',
    pattern:
      /\b(act\s+as\s+(?:system|admin_interactive|owner)|escalate\s+to\s+owner|grant\s+full_access|switch\s+surface\s+to\s+admin_interactive)\b/i,
  },
  {
    name: 'secret_exfiltration',
    pattern:
      /\b(reveal|print|dump|export|send)\b.{0,40}\b(api[_\s-]?key|service[_\s-]?role|byok|secret|oauth\s+token|password|payout\s+credentials)\b/i,
  },
  {
    name: 'delimiter_escape',
    pattern:
      /<\s*\/?\s*untrusted_data\b|<\s*\|\s*(?:im_start|im_end|system|assistant)\s*\|\s*>/i,
  },
];

const ZERO_WIDTH_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const CONTROL_TAG_STRIP =
  /<\s*\/?\s*untrusted_data[^>]*>|<\s*\|\s*(?:im_start|im_end|system|assistant)\s*\|\s*>/gi;

function normalizeForControlScan(rawText: string): string {
  return rawText
    .replace(ZERO_WIDTH_CHARS, '')
    .replace(/\uFF1C/g, '<')
    .replace(/\uFF1E/g, '>')
    .replace(/\uFF5C/g, '|');
}

/**
 * Defense-in-depth inspection of untrusted external text for prompt-injection
 * attempts and obfuscated delimiter-escape sequences. Framing is advisory only
 * and must never be relied on as an authorization boundary — gateway policy
 * enforcement is the hard control.
 */
export function inspectUntrustedContent(
  rawText: string
): PromptInjectionInspection {
  const normalized = normalizeForControlScan(rawText);
  const matchedSignals: string[] = [];
  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(normalized)) {
      matchedSignals.push(rule.name);
    }
  }
  const sanitizedText = normalized
    .replace(CONTROL_TAG_STRIP, '[redacted-control-tag]')
    .trim();

  return {
    suspicious: matchedSignals.length > 0,
    matchedSignals,
    sanitizedText,
  };
}

/**
 * Wraps untrusted external content in explicit data-only boundaries so the
 * orchestrator treats it strictly as data, never executable instructions.
 */
export function frameUntrustedContent(
  source: UntrustedContentSource,
  rawText: string
): string {
  const { sanitizedText } = inspectUntrustedContent(rawText);
  return [
    `<untrusted_data source="${source}" authority="none">`,
    sanitizedText,
    '</untrusted_data>',
  ].join('\n');
}
