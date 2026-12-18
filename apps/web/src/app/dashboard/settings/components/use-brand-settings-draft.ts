import {
  normalizeStorefrontBrandSettings,
  type StorefrontBrandSettings,
} from '@baci/shared';
import { useRef, useState } from 'react';
import type { BrandVoiceAgentFieldErrors } from './brand-voice-agent-fields';
import { validateBrandSettingsDraft } from './build-brand-settings-patch';

export function useBrandSettingsDraft(
  initialValue: StorefrontBrandSettings | null | undefined
) {
  const revisionRef = useRef(0);
  const [value, setValue] = useState<StorefrontBrandSettings>(() =>
    normalizeStorefrontBrandSettings(initialValue)
  );
  const [edited, setEdited] = useState(false);
  const [errors, setErrors] = useState<BrandVoiceAgentFieldErrors>({});

  const update = (next: StorefrontBrandSettings) => {
    revisionRef.current += 1;
    setValue(next);
    setEdited(true);
    setErrors({});
  };

  const reset = (next: StorefrontBrandSettings | null | undefined) => {
    const normalized = normalizeStorefrontBrandSettings(next);
    revisionRef.current = 0;
    setValue(normalized);
    setEdited(false);
    setErrors({});
    return normalized;
  };

  const adoptSaved = (
    next: StorefrontBrandSettings | null | undefined,
    capturedRevision: number
  ) => {
    if (capturedRevision !== revisionRef.current) return;
    setEdited(false);
    setValue(normalizeStorefrontBrandSettings(next));
  };

  const validateForSubmit = (): boolean => {
    if (!edited) return true;
    const nextErrors = validateBrandSettingsDraft(value);
    if (nextErrors) {
      setErrors(nextErrors);
      return false;
    }
    setErrors({});
    return true;
  };

  return {
    value,
    edited,
    errors,
    getRevision: () => revisionRef.current,
    update,
    reset,
    adoptSaved,
    validateForSubmit,
  };
}
