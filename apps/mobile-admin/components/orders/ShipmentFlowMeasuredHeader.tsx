import { type ReactNode, useContext } from 'react';
import { View } from 'react-native';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';
import { styles } from './ShipmentFlowSheet.styles';

export function ShipmentFlowMeasuredHeader({
  children,
}: {
  children: ReactNode;
}) {
  const measurements = useContext(ShipmentFlowMeasurementsContext);
  if (!measurements) return children;

  return (
    <View
      onLayout={(event) =>
        measurements.setHeaderHeight(event.nativeEvent.layout.height)
      }
      style={styles.keyboardSheet}
      testID="shipment-sheet-header"
    >
      {children}
    </View>
  );
}
