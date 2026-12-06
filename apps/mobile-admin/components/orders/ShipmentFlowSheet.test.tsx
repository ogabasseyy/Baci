import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getOrderFulfillmentIdentifierItems } from '@/lib/order-fulfillment-details';
import { ShipmentFlowSheet } from './ShipmentFlowSheet';

const runtimeState = vi.hoisted(() => ({
  isIos: true,
  keyboardHeight: 0,
  keyboardShown: false,
}));

const layoutEvents = vi.hoisted(
  () =>
    new Map<
      string,
      (event: { nativeEvent: { layout: { height: number } } }) => void
    >()
);

function reportLayout(testID: string, height: number) {
  act(() =>
    layoutEvents.get(testID)?.({ nativeEvent: { layout: { height } } })
  );
}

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

vi.mock('@/components/ui/SafeImage', () => ({
  default: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
}));

vi.mock('@/config/runtime-platform', () => ({
  isRuntimePlatform: (platform: string) =>
    platform === 'ios' ? runtimeState.isIos : false,
}));

vi.mock('@/hooks/useKeyboardShown', () => ({
  useKeyboardShown: () => runtimeState.keyboardShown,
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
    index,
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
    index?: number;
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
      data-index={index}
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
    bounces,
    children,
    contentContainerStyle,
    keyboardDismissMode,
  }: {
    bounces?: boolean;
    children: ReactNode;
    contentContainerStyle?: { paddingBottom?: number };
    keyboardDismissMode?: string;
  }) => (
    <div
      data-testid="shipment-gorhom-scroll"
      data-bounces={bounces}
      data-bottom-space={contentContainerStyle?.paddingBottom}
      data-dismiss-mode={keyboardDismissMode}
    >
      {children}
    </div>
  ),
  BottomSheetTextInput: ({
    accessibilityLabel,
    inputAccessoryViewButtonLabel,
    onSubmitEditing,
  }: {
    accessibilityLabel?: string;
    inputAccessoryViewButtonLabel?: string;
    onSubmitEditing?: () => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      data-keypad-action={inputAccessoryViewButtonLabel}
      data-testid="gorhom-input"
      onKeyDown={(event) => {
        if (event.key === 'Enter') onSubmitEditing?.();
      }}
    />
  ),
}));

vi.mock('react-native-keyboard-controller', () => ({
  KeyboardExtender: ({
    children,
    enabled = true,
  }: {
    children: ReactNode;
    enabled?: boolean;
  }) => (enabled ? <div data-testid="keypad-bar">{children}</div> : null),
  useKeyboardState: (select: (state: { height: number }) => number) =>
    select({ height: runtimeState.keyboardHeight }),
  KeyboardAwareScrollView: ({
    bottomOffset,
    children,
    contentContainerStyle,
    decelerationRate,
    extraKeyboardSpace,
    testID,
  }: {
    bottomOffset: number;
    children: ReactNode;
    contentContainerStyle: { paddingBottom: number };
    decelerationRate?: string;
    extraKeyboardSpace: number;
    testID?: string;
  }) => (
    <div
      data-bottom-offset={bottomOffset}
      data-bottom-padding={contentContainerStyle.paddingBottom}
      data-deceleration={decelerationRate}
      data-extra-keyboard-space={extraKeyboardSpace}
      data-testid={testID}
    >
      {children}
    </div>
  ),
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
    ScrollView: ({
      children,
      testID,
    }: {
      children?: ReactNode;
      testID?: string;
    }) => <div data-testid={testID}>{children}</div>,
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
    View: ({
      children,
      onLayout,
      testID,
    }: {
      children?: ReactNode;
      onLayout?: (event: {
        nativeEvent: { layout: { height: number } };
      }) => void;
      testID?: string;
    }) => {
      if (testID && onLayout) layoutEvents.set(testID, onLayout);
      return <div data-testid={testID}>{children}</div>;
    },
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
    runtimeState.keyboardHeight = 0;
    runtimeState.keyboardShown = false;
    layoutEvents.clear();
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
          quoteIsPreview: false,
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

  it('shows the matching device photo on each identifier step', () => {
    const items = getOrderFulfillmentIdentifierItems([
      {
        display_image_url: 'https://example.com/iphone.jpg',
        id: 'phone',
        name: 'iPhone',
        price: 100,
        product_id: 'iphone',
        product_name: 'iPhone',
        quantity: 1,
      },
      {
        id: 'tablet',
        image_url: 'https://example.com/ipad.jpg',
        name: 'iPad',
        price: 200,
        product_id: 'ipad',
        product_name: 'iPad',
        quantity: 1,
      },
    ]);
    const fulfillmentDetails = { imei: '', items, serialNumber: '' };
    const { rerender } = render(
      <ShipmentFlowSheet
        {...defaultProps}
        fulfillmentDetails={fulfillmentDetails}
      />
    );

    expect(screen.getByRole('img', { name: 'iPhone photo' })).toHaveAttribute(
      'src',
      'https://example.com/iphone.jpg'
    );

    rerender(
      <ShipmentFlowSheet
        {...defaultProps}
        fulfillmentDetails={fulfillmentDetails}
        fulfillmentItemIndex={1}
      />
    );

    expect(screen.getByRole('img', { name: 'iPad photo' })).toHaveAttribute(
      'src',
      'https://example.com/ipad.jpg'
    );
    expect(screen.queryByRole('img', { name: 'iPhone photo' })).toBeNull();
  });

  it('puts save on the iOS keypad and restores the sheet footer when it closes', () => {
    const onContinueFromDetails = vi.fn();
    const props = { ...defaultProps, onContinueFromDetails };
    const { rerender } = render(<ShipmentFlowSheet {...props} />);

    expect(
      screen.getByRole('button', { name: 'Save & Continue' })
    ).toBeVisible();
    runtimeState.keyboardShown = true;
    rerender(<ShipmentFlowSheet {...props} />);

    const keypad = within(screen.getByTestId('keypad-bar'));
    expect(
      within(screen.getByTestId('shipment-gorhom-footer')).queryByRole(
        'button',
        {
          name: 'Save & Continue',
        }
      )
    ).toBeNull();
    fireEvent.click(keypad.getByRole('button', { name: 'Save & Continue' }));
    const [imei, serial] = screen.getAllByTestId('gorhom-input');
    expect(imei).not.toHaveAttribute('data-keypad-action');
    fireEvent.keyDown(imei, { key: 'Enter' });
    fireEvent.keyDown(serial, { key: 'Enter' });
    expect(onContinueFromDetails).toHaveBeenCalledTimes(3);

    runtimeState.keyboardShown = false;
    rerender(<ShipmentFlowSheet {...props} />);
    expect(
      screen.getByRole('button', { name: 'Save & Continue' })
    ).toBeVisible();
  });

  it('moves the entire iOS shipping sheet with the keyboard and restores its position', () => {
    render(<ShipmentFlowSheet {...defaultProps} />);

    const sheet = screen.getByTestId('shipment-gorhom-sheet');
    expect(sheet).toHaveAttribute('data-keyboard-behavior', 'interactive');
    expect(sheet).toHaveAttribute('data-keyboard-blur', 'restore');
    const footer = screen.getByRole('button', { name: 'Save & Continue' });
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

  it('opens Shipping at the scrollable position and keeps the header and footer outside the form', () => {
    const { rerender } = render(<ShipmentFlowSheet {...defaultProps} />);
    const sheet = screen.getByTestId('shipment-gorhom-sheet');
    expect(sheet).toHaveAttribute('data-fit-content', 'false');
    expect(sheet).toHaveAttribute('data-snap-points', '74%,88%');
    expect(sheet).toHaveAttribute('data-index', '0');
    expect(sheet).toHaveAttribute('data-content-pan', 'true');
    expect(sheet).toHaveAttribute('data-handle-pan', 'true');
    expect(sheet).toHaveAttribute('data-overdrag', 'false');
    expect(sheet).toHaveAttribute('data-snap-duration', '240');
    expect(sheet).toHaveAttribute('data-drag-handle', 'true');

    rerender(<ShipmentFlowSheet {...defaultProps} step="method" />);
    const scroll = screen.getByTestId('keyboard-sheet-fit-scroll');
    expect(scroll).toHaveAttribute('data-deceleration', 'fast');
    expect(scroll).toHaveAttribute('data-bottom-offset', '8');
    expect(sheet).toHaveAttribute('data-keyboard-behavior', 'interactive');
    expect(sheet).toHaveAttribute('data-index', '1');
    expect(sheet).toHaveAttribute('data-content-pan', 'false');
    expect(scroll).not.toContainElement(
      screen.getByText('Choose Shipping Method')
    );
    expect(scroll).not.toContainElement(
      screen.getByTestId('shipment-gorhom-footer')
    );
    expect(scroll).toContainElement(screen.getByText('Self Fulfill'));

    rerender(<ShipmentFlowSheet {...defaultProps} step="rider" />);
    expect(sheet).toHaveAttribute('data-index', '0');
    expect(screen.getByText('Dispatch Rider')).toBeInTheDocument();
  });

  it('fits Shipping to its options and shrinks again when the waybill form closes', () => {
    const props = { ...defaultProps, step: 'method' as const };
    const { rerender } = render(<ShipmentFlowSheet {...props} />);
    const sheet = screen.getByTestId('shipment-gorhom-sheet');

    reportLayout('keyboard-sheet-header', 160);
    reportLayout('keyboard-sheet-footer-content', 70);
    reportLayout('keyboard-sheet-content', 216);
    // The handle, header, cards, footer, and bottom inset fit in 500 points.
    expect(sheet).toHaveAttribute('data-snap-points', '452,500');
    const scroll = screen.getByTestId('keyboard-sheet-fit-scroll');
    expect(scroll).toHaveAttribute('data-bottom-offset', '78');
    expect(scroll).toHaveAttribute('data-bottom-padding', '104');

    rerender(<ShipmentFlowSheet {...props} selectedMode="external_waybill" />);
    reportLayout('keyboard-sheet-content', 346);
    expect(sheet).toHaveAttribute('data-snap-points', '480,630');

    runtimeState.keyboardHeight = 320;
    rerender(<ShipmentFlowSheet {...props} selectedMode="external_waybill" />);
    expect(scroll).toHaveAttribute('data-extra-keyboard-space', '-320');
    expect(scroll).toHaveAttribute('data-bottom-padding', '78');
    expect(sheet).toHaveAttribute('data-snap-points', '480,630');

    runtimeState.keyboardHeight = 0;
    rerender(<ShipmentFlowSheet {...props} />);
    reportLayout('keyboard-sheet-content', 216);
    expect(sheet).toHaveAttribute('data-snap-points', '452,500');
    expect(scroll).toHaveAttribute('data-bottom-padding', '104');

    reportLayout('keyboard-sheet-content', 900);
    expect(sheet).toHaveAttribute('data-snap-points', '480,736');
    expect(sheet).toHaveAttribute('data-index', '1');
    expect(sheet).toHaveAttribute('data-content-pan', 'false');
  });

  it('lets the step circles navigate without performing a GIG booking', () => {
    const onGoBackToStep = vi.fn();
    const onContinueFromDetails = vi.fn();
    const onContinueFromMethod = vi.fn();
    const props = {
      ...defaultProps,
      onGoBackToStep,
      onContinueFromDetails,
      onContinueFromMethod,
    };
    const { rerender } = render(<ShipmentFlowSheet {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /Step 2: Shipping/ }));
    expect(onContinueFromDetails).toHaveBeenCalledOnce();

    rerender(
      <ShipmentFlowSheet {...props} step="method" selectedMode="provider" />
    );
    const dispatch = screen.getByRole('button', { name: /Step 3: Dispatch/ });
    expect(dispatch).toBeDisabled();
    fireEvent.click(dispatch);
    expect(onContinueFromMethod).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Step 1: Details/ }));
    expect(onGoBackToStep).toHaveBeenCalledWith(0);

    rerender(
      <ShipmentFlowSheet
        {...props}
        step="method"
        selectedMode="self_fulfillment"
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Step 3: Dispatch/ }));
    expect(onContinueFromMethod).toHaveBeenCalledOnce();
  });

  it('keeps the last Details field above Continue with the keyboard open', () => {
    render(<ShipmentFlowSheet {...defaultProps} />);

    const scroll = screen.getByTestId('shipment-gorhom-scroll');
    expect(scroll).toHaveAttribute('data-bounces', 'false');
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

  it('blocks closing and stepping back while confirming a saved delivery address', async () => {
    let resolveConfirm!: () => void;
    const confirmSavedAddress = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        })
    );
    const onClose = vi.fn();
    const onStepBack = vi.fn();
    render(
      <ShipmentFlowSheet
        {...defaultProps}
        step="method"
        selectedMode="provider"
        onClose={onClose}
        onStepBack={onStepBack}
        giglShipping={{
          addressDraft: {},
          missingFields: [],
          state: 'ready',
          quote: null,
          quoteIsPreview: false,
          error: null,
          fundingAccount: null,
          wallet: null,
          beginAddressEdit: undefined,
          confirmSavedAddress,
          ensureFreshQuoteForConfirmation: vi.fn().mockResolvedValue(true),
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
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm delivery address' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(onStepBack).not.toHaveBeenCalled();

    await act(async () => {
      resolveConfirm();
      await Promise.resolve();
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('blocks closing and stepping back while a manual address save is in flight', () => {
    const onClose = vi.fn();
    const onStepBack = vi.fn();
    render(
      <ShipmentFlowSheet
        {...defaultProps}
        step="method"
        selectedMode="provider"
        onClose={onClose}
        onStepBack={onStepBack}
        giglShipping={{
          addressDraft: {},
          missingFields: [],
          state: 'loading',
          quote: null,
          quoteIsPreview: false,
          error: null,
          fundingAccount: null,
          wallet: null,
          isSavingAddress: true,
          beginAddressEdit: undefined,
          confirmSavedAddress: undefined,
          ensureFreshQuoteForConfirmation: vi.fn().mockResolvedValue(true),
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
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel shipment flow' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(onStepBack).not.toHaveBeenCalled();
  });
});
