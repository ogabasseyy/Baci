import { type RefObject, useLayoutEffect, useState } from 'react';
import { Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useOxygenColors } from './OxygenFormPrimitives';
import type { OxygenHostedSurfaceProps } from './OxygenHostedSurface';
import { OxygenHostedSurface } from './OxygenHostedSurface';

export function OxygenHostedModal({
  handlesForeground,
  ...props
}: OxygenHostedSurfaceProps & { handlesForeground?: RefObject<boolean> }) {
  const colors = useOxygenColors();
  // ReactModalHostManager dispatches onShow from the Android Dialog listener.
  // iOS fires it after presenting the view controller.
  const [presented, setPresented] = useState(false);
  useLayoutEffect(() => {
    if (!handlesForeground) return;
    handlesForeground.current = true;
    return () => {
      handlesForeground.current = false;
    };
  }, [handlesForeground]);
  return (
    <Modal
      visible
      animationType="none"
      presentationStyle="fullScreen"
      onShow={() => setPresented(true)}
      onRequestClose={props.onExit}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <OxygenHostedSurface {...props} autoOpenSelfie={presented} />
      </SafeAreaView>
    </Modal>
  );
}
