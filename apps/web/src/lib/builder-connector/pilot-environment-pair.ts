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
