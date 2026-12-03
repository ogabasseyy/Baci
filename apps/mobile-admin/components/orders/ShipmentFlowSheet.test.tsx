import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShipmentFlowSheet } from './ShipmentFlowSheet';

const runtimeState = vi.hoisted(() => ({
  isIos: true,
  sheetTop: 420,
}));

vi.mock('./ShipmentFlowSheetPresence', () => ({
  ShipmentFlowSheetPresence: ({
    accessory,
    children,
    visible,
  }: {
    accessory?: ReactNode;
    children?: ReactNode;
    visible: boolean;
  }) =>
    visible ? (
      <section>
        {children}
        {accessory}
      </section>
    ) : null,
}));

vi.mock('./CheckoutShippingRecoveryPanel', () => ({
  CheckoutShippingRecoveryPanel: ({
    onBlockingChange,
    onBusyChange,
  }: {
    onBlockingChange: (value: boolean) => void;
    onBusyChange: (value: boolean) => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        onBlockingChange(true);
        onBusyChange(true);
      }}
    >
      Start recovery preview
    </button>
  ),
}));

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));

vi.mock('@/config/runtime-platform', () => ({
  isRuntimePlatform: (platform: string) =>
    platform === 'ios' ? runtimeState.isIos : false,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      backgroundLight: '#0b1020',
      border: '#273044',
      card: '#18192a',
      primary: '#4f9cf9',
      text: '#ffffff',
      textOnPrimary: '#ffffff',
      textSecondary: '#a4adbd',
    },
  }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 8, right: 0, bottom: 34, left: 0 }),
}));

vi.mock('@react-native-vector-icons/ionicons', () => ({
  Ionicons: () => null,
  default: () => null,
  __esModule: true,
}));

vi.mock('@gorhom/bottom-sheet', () => ({
  default: ({
    children,
    keyboardBehavior,
    keyboardBlurBehavior,
    enableDynamicSizing,
    maxDynamicContentSize,
    snapPoints,
    enableContentPanningGesture,
    enableHandlePanningGesture,
    enableOverDrag,
    animationConfigs,
    handleComponent,
    footerComponent: Footer,
  }: {
    children: ReactNode;
    keyboardBehavior: string;
    keyboardBlurBehavior: string;
    enableDynamicSizing: boolean;
    maxDynamicContentSize?: number;
    snapPoints?: string[];
    enableContentPanningGesture?: boolean;
    enableHandlePanningGesture?: boolean;
    enableOverDrag?: boolean;
    animationConfigs?: { duration: number };
    handleComponent?: unknown;
    footerComponent?: () => ReactNode;
  }) => (
    <div
      data-testid="shipment-gorhom-sheet"
      data-keyboard-behavior={keyboardBehavior}
      data-keyboard-blur={keyboardBlurBehavior}
      data-fit-content={enableDynamicSizing}
      data-max-height={maxDynamicContentSize}
      data-snap-points={snapPoints?.join(',')}
      data-content-pan={enableContentPanningGesture}
      data-handle-pan={enableHandlePanningGesture}
      data-overdrag={enableOverDrag}
      data-snap-duration={animationConfigs?.duration}
      data-drag-handle={handleComponent !== null}
    >
      {children}
      {Footer ? <Footer /> : null}
    </div>
  ),
  useBottomSheetTimingConfigs: (configs: unknown) => configs,
  BottomSheetFooter: ({
    bottomInset,
    children,
  }: {
    bottomInset: number;
    children: ReactNode;
  }) => (
    <footer
      data-testid="shipment-gorhom-footer"
      data-bottom-inset={bottomInset}
    >
      {children}
    </footer>
  ),
  BottomSheetScrollView: ({
    alwaysBounceVertical,
    bounces,
    children,
    contentContainerStyle,
    keyboardDismissMode,
  }: {
    alwaysBounceVertical?: boolean;
    bounces?: boolean;
    children: ReactNode;
    contentContainerStyle?: { paddingBottom?: number };
    keyboardDismissMode?: string;
  }) => (
    <div
      data-testid="shipment-gorhom-scroll"
      data-always-bounce={alwaysBounceVertical}
      data-bounces={bounces}
      data-bottom-space={contentContainerStyle?.paddingBottom}
      data-dismiss-mode={keyboardDismissMode}
    >
      {children}
    </div>
  ),
  BottomSheetTextInput: ({
    accessibilityLabel,
  }: {
    accessibilityLabel?: string;
  }) => <input aria-label={accessibilityLabel} data-testid="gorhom-input" />,
}));

vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({
      children,
      style,
      testID,
    }: {
      children: ReactNode;
      style: Record<string, unknown>[];
      testID: string;
    }) => (
      <div data-testid={testID} data-max-height={style.at(-1)?.maxHeight}>
        {children}
      </div>
    ),
  },
  useAnimatedStyle: (build: () => object) => build(),
  useSharedValue: () => ({ get: () => runtimeState.sheetTop }),
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock('@/components/ui/KeyboardAwareModalContainer', () => ({
  KeyboardAwareModalContainer: ({
    children,
    keyboardVerticalOffset,
  }: {
    children?: ReactNode;
    keyboardVerticalOffset?: number;
  }) => (
    <section
      data-keyboard-offset={keyboardVerticalOffset}
      data-testid="keyboard-aware-container"
    >
      {children}
    </section>
  ),
}));

vi.mock('./ShipmentIdentifierScanner', () => ({
  ShipmentIdentifierScanner: ({
    field,
    visible,
  }: {
    field: string;
    visible: boolean;
  }) =>
    visible ? (
      <div data-field={field} data-testid="identifier-scanner" />
    ) : null,
}));

vi.mock('react-native', () => {
  return {
    ActivityIndicator: () => <span aria-label="Loading" role="status" />,
    KeyboardAvoidingView: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    Modal: ({
      children,
      visible,
    }: {
      children?: ReactNode;
      visible?: boolean;
    }) => (visible ? <section>{children}</section> : null),
    Pressable: ({
      accessibilityLabel,
      children,
      disabled,
      onPress,
    }: {
      accessibilityLabel?: string;
      children?: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) => (
      <button
        aria-label={accessibilityLabel}
        disabled={disabled}
        onClick={onPress}
        type="button"
      >
        {children}
      </button>
    ),
    ScrollView: ({ children }: { children?: ReactNode }) => (
      <div>{children}</div>
    ),
    StyleSheet: {
      absoluteFill: {},
      create: (styles: Record<string, unknown>) => styles,
      flatten: (styles: Record<string, unknown>[]) =>
        Object.assign({}, ...styles),
      hairlineWidth: 1,
    },
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    TextInput: ({
      onChangeText,
      placeholder,
      value,
    }: {
      onChangeText?: (value: string) => void;
      placeholder?: string;
      value?: string;
    }) => (
      <input
        onChange={(event) => onChangeText?.(event.currentTarget.value)}
        placeholder={placeholder}
        value={value}
      />
    ),
    useWindowDimensions: () => ({ height: 808, width: 390 }),
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});

const defaultProps = {
  canUseProvider: true,
  fulfillmentDetails: { imei: '', items: [], serialNumber: '' },
  fulfillmentItemIndex: 0,
  hasExistingFulfillment: false,
  isSubmitting: false,
  onClose: vi.fn(),
  onConfirmSelfFulfillment: vi.fn(),
  onContinueFromDetails: vi.fn(),
  onContinueFromMethod: vi.fn(),
  onFulfillmentDetailsChange: vi.fn(),
  onModeChange: vi.fn(),
  onRiderPhoneChange: vi.fn(),
  onSelectSavedRider: vi.fn(),
  onStepBack: vi.fn(),
  orderNumber: 'ORD-290626-BA9E79',
  providerLabel: 'Topship',
  requiresFulfillment: true,
  riderPhone: '',
  savedRiders: [],
  selectedMode: 'self_fulfillment' as const,
  step: 'details' as const,
  visible: true,
};

describe('ShipmentFlowSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtimeState.isIos = true;
  });

  it('confirms the saved delivery address before allowing GIG booking', async () => {
    const confirmSavedAddress = vi.fn().mockResolvedValue(undefined);
    const onContinueFromMethod = vi.fn();
    const bookingGate = vi.fn().mockResolvedValue(true);
    render(
      <ShipmentFlowSheet
        {...defaultProps}
        step="method"
        selectedMode="provider"
        giglShipping={{
          addressDraft: {},
          missingFields: [],
          state: 'ready',
          quote: null,
          error: null,
          fundingAccount: null,
          wallet: null,
          beginAddressEdit: undefined,
          confirmSavedAddress,
          ensureFreshQuoteForConfirmation: bookingGate,
          saveAddressAndRequestQuote: vi.fn(),
          refreshBalance: vi.fn(),
          refreshFundingAccount: vi.fn(),
          requestQuote: vi.fn(),
          reset: vi.fn(),
          startFunding: vi.fn(),
          startTransferPoll: vi.fn(),
          updateAddressField: vi.fn(),
          selectAddressPlace: vi.fn(),
        }}
        onContinueFromMethod={onContinueFromMethod}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm delivery address' })
    );
    expect(confirmSavedAddress).toHaveBeenCalledOnce();
    expect(bookingGate).not.toHaveBeenCalled();
    expect(onContinueFromMethod).not.toHaveBeenCalled();
  });

  it('moves the entire iOS shipping sheet with the keyboard and restores its position', () => {
    render(<ShipmentFlowSheet {...defaultProps} />);

    const sheet = screen.getByTestId('shipment-gorhom-sheet');
    expect(sheet).toHaveAttribute('data-keyboard-behavior', 'interactive');
    expect(sheet).toHaveAttribute('data-keyboard-blur', 'restore');
    const footer = screen.getByRole('button', { name: 'Continue' });
    const keyboardFooter = screen.getByTestId('shipment-gorhom-footer');
    expect(keyboardFooter).toHaveAttribute('data-bottom-inset', '34');
    expect(keyboardFooter).toContainElement(footer);
    expect(sheet).toContainElement(footer);
    expect(screen.getByTestId('shipment-gorhom-scroll')).not.toContainElement(
      footer
    );
    expect(
      screen.queryByTestId('keyboard-aware-container')
    ).not.toBeInTheDocument();
  });

  it.each([
    ['details', 'Fulfillment Details'],
    ['method', 'Choose Shipping Method'],
    ['rider', 'Dispatch Rider'],
  ] as const)('sizes the %s step to its content with a height cap', (step, title) => {
    render(<ShipmentFlowSheet {...defaultProps} step={step} />);
    const sheet = screen.getByTestId('shipment-gorhom-sheet');
    const scroll = screen.getByTestId('shipment-gorhom-scroll');

    expect(sheet).toHaveAttribute('data-fit-content', 'true');
    expect(sheet).toHaveAttribute('data-max-height', '656');
    expect(sheet).toHaveAttribute('data-snap-points', '100%');
    expect(sheet).toHaveAttribute('data-overdrag', 'false');
    expect(sheet).toHaveAttribute('data-snap-duration', '240');
    expect(sheet).toHaveAttribute('data-content-pan', 'false');
    expect(sheet).toHaveAttribute('data-handle-pan', 'true');
    expect(screen.getByTestId('shipment-scroll-viewport')).toHaveAttribute(
      'data-max-height',
      '388'
    );
    expect(sheet).toHaveAttribute('data-drag-handle', 'true');
    expect(scroll).toContainElement(screen.getByText(title));
    expect(scroll).not.toContainElement(
      screen.getByTestId('shipment-gorhom-footer')
    );
  });

  it('allows a short swipe in Details and keeps the last field above Continue', () => {
    render(<ShipmentFlowSheet {...defaultProps} />);

    const scroll = screen.getByTestId('shipment-gorhom-scroll');
    expect(scroll).toHaveAttribute('data-always-bounce', 'true');
    expect(scroll).toHaveAttribute('data-bounces', 'true');
    expect(scroll).toHaveAttribute('data-bottom-space', '34');
    expect(scroll).toHaveAttribute('data-dismiss-mode', 'interactive');
  });

  it('registers the iOS waybill field with Gorhom', () => {
    render(
      <ShipmentFlowSheet
        {...defaultProps}
        externalWaybill={{
          check: vi.fn(),
          error: null,
          link: vi.fn(),
          preview: null,
          reset: vi.fn(),
          setWaybill: vi.fn(),
          state: 'idle',
          waybill: '',
        }}
        selectedMode="external_waybill"
        step="method"
      />
    );

    expect(
      screen.getByRole('textbox', { name: 'GIG waybill number' })
    ).toHaveAttribute('data-testid', 'gorhom-input');
  });

  it('keeps the existing Android keyboard container', () => {
    runtimeState.isIos = false;

    render(<ShipmentFlowSheet {...defaultProps} />);

    expect(screen.getByTestId('keyboard-aware-container')).toBeInTheDocument();
    expect(
      screen.queryByTestId('shipment-gorhom-sheet')
    ).not.toBeInTheDocument();
  });

  it('closes when the outside cancel region is tapped', () => {
    render(<ShipmentFlowSheet {...defaultProps} />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );

    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps outside cancellation disabled while submitting', () => {
    render(<ShipmentFlowSheet {...defaultProps} isSubmitting />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );

    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it('resets the identifier scanner when the sheet closes while still mounted', () => {
    const { rerender } = render(<ShipmentFlowSheet {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: 'Scan IMEI' }));

    expect(screen.getByTestId('identifier-scanner')).toHaveAttribute(
      'data-field',
      'imei'
    );

    rerender(<ShipmentFlowSheet {...defaultProps} visible={false} />);
    rerender(<ShipmentFlowSheet {...defaultProps} visible={true} />);

    expect(screen.queryByTestId('identifier-scanner')).not.toBeInTheDocument();
  });
  it('blocks booking and dismissing while recovery is in flight', () => {
    render(
      <ShipmentFlowSheet
        {...defaultProps}
        step="method"
        selectedMode="provider"
        recoveryOrder={{ id: 'o' } as never}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Start recovery preview' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Book with Topship' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );
    expect(defaultProps.onContinueFromMethod).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });
});
