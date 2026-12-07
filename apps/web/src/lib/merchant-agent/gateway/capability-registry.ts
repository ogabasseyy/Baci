import type {
  CapabilityDescriptor,
  CapabilitySurface,
} from '@baci/shared/contracts';
import { hasPermission, type UserAccess } from '@/lib/api-auth';
import { READ_CAPABILITY_DESCRIPTORS } from './capability-read-descriptors';
import { WRITE_CAPABILITY_DESCRIPTORS } from './capability-write-descriptors';

export const MERCHANT_CAPABILITY_REGISTRY: readonly CapabilityDescriptor[] = [
  ...READ_CAPABILITY_DESCRIPTORS,
  ...WRITE_CAPABILITY_DESCRIPTORS,
];

const REGISTRY_MAP = new Map<string, CapabilityDescriptor>(
  MERCHANT_CAPABILITY_REGISTRY.map((entry) => [entry.id, entry])
);

export function getCapabilityDescriptor(
  id: string
): CapabilityDescriptor | undefined {
  return REGISTRY_MAP.get(id);
}

export function listCapabilitiesForSurface(
  surface: CapabilitySurface,
  access: UserAccess
): CapabilityDescriptor[] {
  return MERCHANT_CAPABILITY_REGISTRY.filter((cap) => {
    const policy = cap.surfaces[surface];
    if (!policy?.enabled) return false;
    if (policy.permissions.length === 0) return true;
    return policy.requireAllPermissions
      ? policy.permissions.every((p) =>
          hasPermission(access, p.resource, p.action)
        )
      : policy.permissions.some((p) =>
          hasPermission(access, p.resource, p.action)
        );
  });
}

export function exportCapabilityCatalog(): readonly CapabilityDescriptor[] {
  return MERCHANT_CAPABILITY_REGISTRY;
}
