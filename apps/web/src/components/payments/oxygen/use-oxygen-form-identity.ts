import { type RefObject, useState } from 'react';
import { clearOxygenControlError } from './oxygen-form-invalid-field';
export function useOxygenFormIdentity(
  formRef: RefObject<HTMLFormElement | null>,
  capture: () => void,
  initial: { first_name: string; last_name: string }
) {
  const [identity, setIdentity] = useState(initial);
  function updateName(next: typeof identity) {
    const form = formRef.current;
    if (!form) return;
    for (const [key, value] of Object.entries(next)) {
      const input = form.elements.namedItem(key);
      if (input instanceof HTMLInputElement) {
        input.value = value;
        clearOxygenControlError(input);
      }
    }
    setIdentity(next);
    capture();
  }
  function syncIdentity(input: EventTarget) {
    if (
      input instanceof HTMLInputElement &&
      (input.name === 'first_name' || input.name === 'last_name')
    )
      setIdentity({ ...identity, [input.name]: input.value });
  }
  return { identity, syncIdentity, updateName };
}
