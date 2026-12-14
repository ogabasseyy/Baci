import type { Properties } from 'posthog-js';

// React 418/419 are hydration mismatch and Suspense fallback/client-render
// switches; keep modern-browser occurrences actionable and filter only known
// unsupported browser noise below.
const REACT_HYDRATION_OR_SUSPENSE_ERROR_PATTERN =
  /react\.dev\/errors\/(?:418|419)\b/;
const SYNTHETIC_SCRIPT_ERROR_MESSAGE = 'Script error.';
// Third-party Windows Chrome / Outlook SafeLinks injected-bridge rejections
// surface as synthetic UnhandledRejections with zero JS stack frames.
const SYNTHETIC_THIRD_PARTY_BRIDGE_REJECTION_PATTERN =
  /\bObject Not Found Matching Id:\d+,\s*MethodName:\w+,\s*ParamCount:\d+\b/;

type SupportedBrowserVersion = {
  major: number;
  minor: number;
};

// Match the current supported browser floor used by the web app so old browser
// compatibility failures do not hide real hydration issues in supported Chrome,
// Firefox, Safari, or Edge versions.
const MIN_SUPPORTED_BROWSER_VERSION_BY_NAME: Record<
  string,
  SupportedBrowserVersion
> = {
  chrome: { major: 93, minor: 0 },
  chromium: { major: 93, minor: 0 },
  edge: { major: 93, minor: 0 },
  firefox: { major: 92, minor: 0 },
  ios: { major: 15, minor: 4 },
  safari: { major: 15, minor: 4 },
  'mobile safari': { major: 15, minor: 4 },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getStringValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }

  if (typeof value === 'number') {
    return [String(value)];
  }

  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item) => getStringValues(item));
}

function getExceptionMessages(properties: Properties): string[] {
  const exceptionValues = getStringValues(properties.$exception_values);
  const exceptionListMessages = Array.isArray(properties.$exception_list)
    ? properties.$exception_list.flatMap((entry) =>
        isRecord(entry) ? getStringValues(entry.value) : []
      )
    : [];

  return [...exceptionValues, ...exceptionListMessages];
}

function hasStackFrames(entry: Record<string, unknown>): boolean {
  const stacktrace = entry.stacktrace;
  if (!isRecord(stacktrace) || !Array.isArray(stacktrace.frames)) {
    return false;
  }

  return stacktrace.frames.length > 0;
}

/**
 * Detects synthetic cross-origin script exceptions. Browsers collapse those
 * failures to "Script error.", and PostHog confirms the synthetic source with
 * mechanism.synthetic=true; missing exception structure safely stays actionable.
 */
function hasSyntheticScriptError(properties: Properties): boolean {
  if (
    !getExceptionMessages(properties).some(
      (message) => message === SYNTHETIC_SCRIPT_ERROR_MESSAGE
    )
  ) {
    return false;
  }

  return Array.isArray(properties.$exception_list)
    ? properties.$exception_list.some(
        (entry) =>
          isRecord(entry) &&
          isRecord(entry.mechanism) &&
          entry.mechanism.synthetic === true
      )
    : false;
}

/**
 * Detects synthetic zero-frame third-party browser/email-link bridge rejections
 * (e.g. Outlook SafeLinks / injected WebView bridges reporting
 * "Object Not Found Matching Id:<N>, MethodName:update, ParamCount:4").
 * Requires synthetic=true and zero stack frames across every exception entry so
 * real app errors or chained exceptions stay visible.
 */
function hasSyntheticThirdPartyBridgeRejection(
  properties: Properties
): boolean {
  if (
    !Array.isArray(properties.$exception_list) ||
    properties.$exception_list.length === 0
  ) {
    return false;
  }

  return properties.$exception_list.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.value === 'string' &&
      SYNTHETIC_THIRD_PARTY_BRIDGE_REJECTION_PATTERN.test(entry.value) &&
      isRecord(entry.mechanism) &&
      entry.mechanism.synthetic === true &&
      !hasStackFrames(entry)
  );
}

function parseBrowserVersion(value: unknown): SupportedBrowserVersion | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return parseBrowserVersion(String(value));
  }

  if (typeof value !== 'string') {
    return null;
  }

  const match = value.match(/(\d+)(?:\.(\d+))?/);
  if (!match) {
    return null;
  }

  const major = Number.parseInt(match[1] ?? '', 10);
  const minor = Number.parseInt(match[2] ?? '0', 10);
  return Number.isFinite(major) && Number.isFinite(minor)
    ? { major, minor }
    : null;
}

function isBelowSupportedBrowserFloor(properties: Properties): boolean {
  const browserName = String(properties.$browser ?? '')
    .trim()
    .toLowerCase();
  const browserVersion = parseBrowserVersion(properties.$browser_version);

  if (!browserName || browserVersion === null) {
    return false;
  }

  const minimumSupportedVersion =
    MIN_SUPPORTED_BROWSER_VERSION_BY_NAME[browserName];

  if (!minimumSupportedVersion) {
    return false;
  }

  return (
    browserVersion.major < minimumSupportedVersion.major ||
    (browserVersion.major === minimumSupportedVersion.major &&
      browserVersion.minor < minimumSupportedVersion.minor)
  );
}

export function shouldSuppressClientException(properties: Properties): boolean {
  if (
    hasSyntheticScriptError(properties) ||
    hasSyntheticThirdPartyBridgeRejection(properties)
  ) {
    return true;
  }

  const messages = getExceptionMessages(properties);
  return (
    isBelowSupportedBrowserFloor(properties) &&
    messages.some((message) =>
      REACT_HYDRATION_OR_SUSPENSE_ERROR_PATTERN.test(message)
    )
  );
}
