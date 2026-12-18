const OXYGEN_RECONCILIATION_CRON_PATH =
  '/api/cron/oxygen-callback-reconciliation';

/**
 * Emits a sanitized summary or disabled warning for the Oxygen web cron
 * route without exposing unexpected response properties in worker logs.
 */
export function logOxygenCronOutcome({
  pathname,
  path,
  status,
  bodyPayload,
  logger,
}) {
  if (
    pathname !== OXYGEN_RECONCILIATION_CRON_PATH ||
    bodyPayload === null ||
    typeof bodyPayload.enabled !== 'boolean'
  ) {
    return false;
  }

  const summary = {
    enabled: bodyPayload.enabled,
    ...(bodyPayload.backlog !== undefined
      ? { backlog: bodyPayload.backlog }
      : {}),
    ...(bodyPayload.bookingCancellation !== undefined
      ? { bookingCancellation: bodyPayload.bookingCancellation }
      : {}),
    ...(bodyPayload.eligibility !== undefined
      ? { eligibility: bodyPayload.eligibility }
      : {}),
  };

  if (bodyPayload.enabled === false) {
    logger.warn(
      `[run-web-cron] ${path} completed with HTTP ${status} (enabled=false): ${JSON.stringify(summary)}`
    );
  } else {
    logger.log(
      `[run-web-cron] ${path} completed with HTTP ${status}: ${JSON.stringify(summary)}`
    );
  }

  return true;
}
