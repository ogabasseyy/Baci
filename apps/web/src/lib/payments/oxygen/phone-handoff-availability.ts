import 'server-only';
import type { OxygenPhoneConfiguration } from './phone-handoff-configuration';

export function isOxygenPhoneHandoffAvailable(
  connection: { phoneConfiguration: OxygenPhoneConfiguration | null } | null
): boolean {
  return Boolean(
    connection &&
      (connection.phoneConfiguration ||
        (process.env.NODE_ENV === 'development' &&
          process.env.NEXT_PUBLIC_OXYGEN_LOCAL_CHECKOUT === 'true'))
  );
}
