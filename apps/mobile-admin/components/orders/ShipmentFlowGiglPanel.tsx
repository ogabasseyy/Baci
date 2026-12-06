import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { OrderGiglShippingState } from '@/hooks/orders/useOrderGiglShipping';
import { useTheme } from '@/hooks/useTheme';
import type { OrderGiglSelectedCountry } from '@/lib/apply-address-country';
import { formatMerchantPrice } from '@/lib/format-merchant-currency';
import type { OrderGiglEditableField } from '@/lib/order-gigl-address-draft';
import type {
  MerchantWalletFundingAccount,
  OrderGiglMissingField,
  OrderGiglQuote,
  OrderGiglReceiver,
  OrderGiglSelectedPlace,
} from '@/lib/order-gigl-shipping';
import {
  type GiglWalletSummary,
  getGiglWalletDetails,
} from './getGiglWalletDetails';
import { ShipmentFlowActionButton } from './ShipmentFlowActionButton';
import { ShipmentFlowGiglAddress } from './ShipmentFlowGiglAddress';
import {
  ShipmentOptionCard,
  type ShipmentOptionDetail,
} from './ShipmentOptionCard';

const formatPrice = (amount: number) =>
  formatMerchantPrice(amount, { payout_currency: 'NGN' });

// The destination row owns street and locality when a street is available.
function getQuoteSummary(
  quote: OrderGiglQuote,
  address: Partial<OrderGiglReceiver>
): string {
  const days = `${quote.estimatedDays} day${quote.estimatedDays === 1 ? '' : 's'}`;
  const place = address.address?.trim()
    ? undefined
    : address.city?.trim() || address.state?.trim();
  return [quote.serviceTier || quote.displayName, days, place]
    .filter(Boolean)
    .join(' · ');
}

// While a price loads the card keeps the height of a priced card the wallet
// can pay, so the common case does not jump when the price arrives. A short
// wallet adds the top-up line and the Fund wallet button on purpose.
const LOADING_PRICE = '₦ …';
const LOADING_DETAILS: ShipmentOptionDetail[] = [{ text: 'From your wallet' }];

interface Props {
  addressDraft: Partial<OrderGiglReceiver>;
  countryUnconfirmed?: boolean;
  error: string | null;
  fundingAccount: MerchantWalletFundingAccount | null;
  missingFields: OrderGiglMissingField[];
  onAddressFieldChange: (field: OrderGiglEditableField, value: string) => void;
  onCountrySelect?: (country: OrderGiglSelectedCountry) => void;
  onEditAddress?: () => void;
  onEnterAddressManually?: () => void;
  onFundWallet: () => void;
  onPlaceSelect: (place: OrderGiglSelectedPlace) => void;
  onRefreshFundingAccount: () => void;
  onModeChange: () => void;
  onRetryQuote: () => void;
  onRefreshQuote?: () => void;
  onTransferred: () => void;
  onUseSavedAddress?: () => void;
  /** Merchant-facing provider name, e.g. "GIG" — shown as "Ship with …". */
  providerName: string;
  quote: OrderGiglQuote | null;
  selected: boolean;
  showsSavedAddressPreview?: boolean;
  isRefreshingQuote?: boolean;
  state: OrderGiglShippingState;
  wallet: GiglWalletSummary | null;
}

export function ShipmentFlowGiglPanel({
  addressDraft,
  countryUnconfirmed = false,
  error,
  fundingAccount,
  missingFields,
  onAddressFieldChange,
  onCountrySelect,
  onEditAddress,
  onEnterAddressManually,
  onFundWallet,
  onPlaceSelect,
  onRefreshFundingAccount,
  onModeChange,
  onRetryQuote,
  onRefreshQuote,
  onTransferred,
  onUseSavedAddress,
  providerName,
  quote,
  selected,
  showsSavedAddressPreview,
  isRefreshingQuote = false,
  state,
  wallet,
}: Props) {
  const { colors } = useTheme();
  const loading = state === 'loading';
  const quoteBusy = loading || isRefreshingQuote;
  const canEditDestination = selected || showsSavedAddressPreview;
  const showDestination = Boolean(
    addressDraft.address?.trim() && (canEditDestination || quote)
  );
  const description = quote
    ? getQuoteSummary(quote, addressDraft)
    : loading
      ? 'Getting a delivery price…'
      : `Get a ${providerName} delivery price for this order.`;
  const price = quote
    ? formatPrice(quote.price)
    : loading
      ? LOADING_PRICE
      : undefined;
  const details = quote
    ? getGiglWalletDetails(wallet)
    : loading
      ? LOADING_DETAILS
      : [];

  return (
    <View>
      <ShipmentOptionCard
        colors={colors}
        description={description}
        details={details}
        footer={
          (selected && missingFields.length > 0) || showDestination ? (
            <ShipmentFlowGiglAddress
              addressDraft={addressDraft}
              countryUnconfirmed={countryUnconfirmed}
              loading={quoteBusy}
              missingFields={missingFields}
              onAddressFieldChange={onAddressFieldChange}
              onCountrySelect={onCountrySelect}
              onEditAddress={canEditDestination ? onEditAddress : undefined}
              onPlaceSelect={onPlaceSelect}
              onRetryQuote={onRetryQuote}
              onUseSavedAddress={onUseSavedAddress}
              showDestination={showDestination}
              selected={selected}
            />
          ) : undefined
        }
        icon="paper-plane-outline"
        onPress={onModeChange}
        price={price}
        selected={selected}
        title={`Ship with ${providerName}`}
        trailingAction={
          quote && onRefreshQuote ? (
            <Pressable
              accessibilityLabel={`Refresh ${providerName} quote`}
              accessibilityRole="button"
              accessibilityState={{
                busy: quoteBusy,
                disabled: quoteBusy,
              }}
              disabled={quoteBusy}
              onPress={onRefreshQuote}
              style={panelStyles.refreshButton}
            >
              <Ionicons
                name="refresh-outline"
                size={20}
                color={quoteBusy ? colors.textMuted : colors.primary}
              />
            </Pressable>
          ) : undefined
        }
      />
      {onEnterAddressManually ? (
        <ShipmentFlowActionButton
          label="Enter delivery address manually"
          onPress={onEnterAddressManually}
        />
      ) : null}

      {selected &&
      quote &&
      wallet &&
      !wallet.paidByBaci &&
      !wallet.canBook &&
      !fundingAccount &&
      state !== 'funding_pending' ? (
        <ShipmentFlowActionButton
          disabled={state === 'funding'}
          label="Fund wallet"
          onPress={onFundWallet}
        />
      ) : null}
      {state === 'funding_pending' && !fundingAccount && !wallet?.paidByBaci ? (
        <View>
          <Text style={{ color: colors.textSecondary }}>
            Your bank transfer account is being prepared. Check again shortly.
          </Text>
          <ShipmentFlowActionButton
            label="Check funding status"
            onPress={onRefreshFundingAccount}
          />
        </View>
      ) : null}

      {selected &&
      !wallet?.paidByBaci &&
      fundingAccount?.status === 'active' ? (
        <View
          style={[
            panelStyles.account,
            {
              borderColor: colors.border,
              backgroundColor: colors.backgroundLight,
            },
          ]}
        >
          <Text style={{ color: colors.text }}>
            {fundingAccount.bankName ?? 'Bank'}
          </Text>
          <Text style={[panelStyles.accountNumber, { color: colors.text }]}>
            {fundingAccount.accountNumber}
          </Text>
          <Text style={{ color: colors.textSecondary }}>
            {fundingAccount.accountName ?? 'Merchant wallet'}
          </Text>
          <View style={panelStyles.copyRow}>
            <ShipmentFlowActionButton
              label="Copy account number"
              onPress={() =>
                void Clipboard.setStringAsync(fundingAccount.accountNumber)
              }
            />
            <ShipmentFlowActionButton
              label="Copy account name"
              onPress={() =>
                void Clipboard.setStringAsync(
                  fundingAccount.accountName ?? 'Merchant wallet'
                )
              }
            />
          </View>
          <ShipmentFlowActionButton
            label="I've transferred"
            onPress={onTransferred}
          />
        </View>
      ) : null}

      {state === 'polling' && !wallet?.paidByBaci ? (
        <Text style={{ color: colors.textSecondary }}>
          Checking your wallet balance…
        </Text>
      ) : null}
      {error ? <Text style={{ color: colors.error }}>{error}</Text> : null}
    </View>
  );
}

const panelStyles = StyleSheet.create({
  refreshButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
  },
  account: {
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
    marginBottom: 12,
    padding: 12,
  },
  accountNumber: { fontSize: 20, fontWeight: '700', letterSpacing: 1 },
  copyRow: { flexDirection: 'row', gap: 8 },
});
