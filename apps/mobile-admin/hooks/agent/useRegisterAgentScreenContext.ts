import {
  type AgentScreenContext,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { useNavigation } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useAgentStore } from '@/stores/agent-store';

interface FocusNavigationLike {
  isFocused?: () => boolean;
  addListener?: (event: 'focus' | 'blur', callback: () => void) => () => void;
}

/**
 * Registers the currently focused screen's metadata into `useAgentStore`.
 * Focus-aware via `expo-router`'s `useNavigation`: re-registers when a mounted
 * tab regains focus, and clears the store on blur or unmount ONLY if the store
 * still holds this screen's exact registered context object. Screen tests that
 * mock `expo-router` should provide `useNavigation`. Active branch scope is
 * merged live inside `MerchantAgentSheetSession`.
 */
export function useRegisterAgentScreenContext(
  context: Omit<
    AgentScreenContext,
    'contractVersion' | 'surface' | 'branchId' | 'branchName'
  > | null
): void {
  const navigation = useNavigation() as FocusNavigationLike | undefined;
  const serialized = context ? JSON.stringify(context) : '';
  const registeredRef = useRef<AgentScreenContext | null>(null);

  useEffect(() => {
    const clearIfOwned = () => {
      if (
        registeredRef.current !== null &&
        useAgentStore.getState().screenContext === registeredRef.current
      ) {
        useAgentStore.getState().setScreenContext(null);
      }
      registeredRef.current = null;
    };

    const registerCurrent = () => {
      if (!serialized) {
        clearIfOwned();
        return;
      }
      const parsed = JSON.parse(serialized) as Omit<
        AgentScreenContext,
        'contractVersion' | 'surface'
      >;
      const boundedLabel =
        typeof parsed.entityLabel === 'string' &&
        parsed.entityLabel.length > 160
          ? `${parsed.entityLabel.slice(0, 159).trimEnd()}…`
          : parsed.entityLabel;
      const nextContext: AgentScreenContext = {
        contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
        surface: 'mobile-admin',
        ...parsed,
        ...(boundedLabel !== undefined ? { entityLabel: boundedLabel } : {}),
      };
      registeredRef.current = nextContext;
      useAgentStore.getState().setScreenContext(nextContext);
    };

    if (!navigation?.isFocused || navigation.isFocused()) {
      registerCurrent();
    }

    const unsubFocus = navigation?.addListener?.('focus', registerCurrent);
    const unsubBlur = navigation?.addListener?.('blur', clearIfOwned);

    return () => {
      unsubFocus?.();
      unsubBlur?.();
      clearIfOwned();
    };
  }, [navigation, serialized]);
}
