import { BUILDER_PILOT_MCP_HOST } from './resource';

export function assertBuilderPilotEnvironmentPair(
  environment: Readonly<Record<string, string | undefined>> = process.env
) {
  const pilotFlag = environment.BUILDER_PRIVATE_PILOT === '1';
  const pilotHost =
    environment.NEXT_PUBLIC_ROOT_DOMAIN === BUILDER_PILOT_MCP_HOST;
  if (pilotFlag && !pilotHost)
    throw new Error('BUILDER_PRIVATE_PILOT requires the dedicated pilot host');
  if (pilotHost && !pilotFlag)
    throw new Error(
      'The dedicated pilot host requires BUILDER_PRIVATE_PILOT=1'
    );
  if (pilotFlag && (environment.VERCEL === '1' || environment.VERCEL_ENV))
    throw new Error(
      'The private builder pilot cannot run in a Vercel deployment'
    );
}

export function isPrivateBuilderPilot() {
  return (
    process.env.BUILDER_PRIVATE_PILOT === '1' &&
    process.env.NEXT_PUBLIC_ROOT_DOMAIN === BUILDER_PILOT_MCP_HOST
  );
}

/** The pilot's broker and preview runtime load their own dedicated config. */
export function assertPrivateBuilderPilotServerEnvironment(
  serverEnv: Readonly<Record<string, string | undefined>>,
  environment: Readonly<Record<string, string | undefined>> = process.env
) {
  const disallowed = Object.entries({
    ...serverEnv,
    BACI_WORKER_PROFILE: environment.BACI_WORKER_PROFILE,
    MYCOVER_SECRET_KEY: environment.MYCOVER_SECRET_KEY,
    PIGGYVEST_API_BASE_URL: environment.PIGGYVEST_API_BASE_URL,
    PVB_SECRET_KEY: environment.PVB_SECRET_KEY,
  }).flatMap(([key, value]) =>
    key !== 'NODE_ENV' && value !== undefined
      ? [`${key} is prohibited in the private builder pilot`]
      : []
  );

  if (disallowed.length > 0) {
    throw new Error(
      `❌ Invalid environment variables: ${disallowed.join(', ')}`
    );
  }
}
