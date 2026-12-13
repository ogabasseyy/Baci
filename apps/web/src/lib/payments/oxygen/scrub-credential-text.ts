export function scrubOxygenCredentialText(text: string): string {
  return text
    .replace(
      /\b(?:proxy-)?authorization\b["']?(?:\s*[:=]\s*|\s+)(?:Basic|Bearer|Digest|Token|ApiKey|Negotiate|NTLM)\s+(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      'credential [redacted]'
    )
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /\b(?:token|secret|api[_ -]?key|password|authorization)\b["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      'credential [redacted]'
    );
}
