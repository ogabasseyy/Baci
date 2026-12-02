import type {
  CreateAgentProductResponse,
  ProductDraft,
} from '@baci/shared/contracts';
import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type UploadedAgentImageRef,
  uploadAgentProductPhotoOnce,
} from '@/hooks/agent/agent-photo-attach';
import { invalidateMerchantAgentProductQueries } from '@/hooks/agent/invalidate-agent-queries';
import { useTheme } from '@/hooks/useTheme';
import { apiClient } from '@/lib/api-client';
import type { AttachedAgentPhoto } from '@/stores/agent-store';
import { agentCardStyles as styles } from './agent-card-styles';

interface EditableDraftProductCardProps {
  draft: ProductDraft;
  merchantId: string;
  attachedPhoto: AttachedAgentPhoto | null;
  onDismissSheet: () => void;
}

export function EditableDraftProductCard({
  draft,
  merchantId,
  attachedPhoto,
  onDismissSheet,
}: EditableDraftProductCardProps) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  // Stable per-card idempotencyKey + cached deterministic upload ensure lost-response
  // retries reuse the exact same Storage object and SQL request_hash (1 upload total!).
  const idempotencyKeyRef = useRef<string>(Crypto.randomUUID());
  const uploadedImageRef = useRef<UploadedAgentImageRef | null>(null);

  const [name, setName] = useState(draft.name);
  const [priceText, setPriceText] = useState(String(draft.price));
  const [stockText, setStockText] = useState(String(draft.stockQuantity));
  const [description, setDescription] = useState(draft.description);
  const [status, setStatus] = useState<'draft' | 'active'>(draft.status);
  const [phase, setPhase] = useState<
    'editing' | 'submitting' | 'created' | 'error'
  >('editing');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdProduct, setCreatedProduct] =
    useState<CreateAgentProductResponse | null>(null);

  const handleCreate = async () => {
    const trimmedPrice = priceText.trim();
    const parsedPrice = Number(trimmedPrice);
    const trimmedStock = stockText.trim();
    const isWholeStock = /^\d+$/.test(trimmedStock);
    const parsedStock = isWholeStock ? Number(trimmedStock) : Number.NaN;
    if (
      !name.trim() ||
      !trimmedPrice ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0 ||
      !isWholeStock ||
      !Number.isSafeInteger(parsedStock) ||
      phase === 'submitting' ||
      phase === 'created'
    ) {
      setErrorMsg('Enter a valid product name, price, and stock quantity.');
      return;
    }

    setPhase('submitting');
    setErrorMsg(null);

    try {
      const imageUrls: string[] = [];
      if (attachedPhoto) {
        const uploaded = await uploadAgentProductPhotoOnce({
          merchantId,
          idempotencyKey: idempotencyKeyRef.current,
          photo: attachedPhoto,
          cachedRef: uploadedImageRef.current,
        });
        uploadedImageRef.current = uploaded;
        imageUrls.push(uploaded.publicUrl);
      }

      const response = await apiClient<CreateAgentProductResponse>(
        '/api/merchant/agent/actions/create-product',
        {
          method: 'POST',
          headers: { 'x-merchant-id': merchantId },
          body: JSON.stringify({
            idempotencyKey: idempotencyKeyRef.current,
            name: name.trim(),
            description: description.trim(),
            price: parsedPrice,
            compareAtPrice: draft.compareAtPrice ?? null,
            costPrice: draft.costPrice ?? null,
            stockQuantity: parsedStock,
            manageStock: draft.manageStock,
            lowStockThreshold: draft.lowStockThreshold,
            sku: draft.sku ?? null,
            brand: draft.brand ?? null,
            categoryId: draft.categoryId ?? null,
            condition: draft.condition,
            status,
            imageUrls,
          }),
        }
      );

      setCreatedProduct(response);
      setPhase('created');
      invalidateMerchantAgentProductQueries(queryClient, response.productId);
    } catch (err) {
      setPhase('error');
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Product creation failed. Tap Retry.'
      );
    }
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.primary },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>
          Product Listing Draft
        </Text>
        {attachedPhoto && (
          <Text style={[styles.badge, { color: colors.success }]}>
            Photo ready
          </Text>
        )}
      </View>

      <TextInput
        editable={phase !== 'created'}
        onChangeText={setName}
        placeholder="Product name"
        placeholderTextColor={colors.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.inputBg,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
        value={name}
      />

      <View style={styles.rowInputs}>
        <TextInput
          editable={phase !== 'created'}
          keyboardType="decimal-pad"
          onChangeText={setPriceText}
          placeholder={`Price (${draft.currency})`}
          placeholderTextColor={colors.placeholder}
          style={[
            styles.input,
            styles.halfInput,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          value={priceText}
        />
        <TextInput
          editable={phase !== 'created'}
          keyboardType="number-pad"
          onChangeText={setStockText}
          placeholder="Stock qty"
          placeholderTextColor={colors.placeholder}
          style={[
            styles.input,
            styles.halfInput,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          value={stockText}
        />
      </View>

      <TextInput
        editable={phase !== 'created'}
        multiline
        numberOfLines={2}
        onChangeText={setDescription}
        placeholder="Short description"
        placeholderTextColor={colors.placeholder}
        style={[
          styles.input,
          {
            backgroundColor: colors.inputBg,
            borderColor: colors.border,
            color: colors.text,
          },
        ]}
        value={description}
      />

      <View style={styles.pillRow}>
        {(['draft', 'active'] as const).map((option) => {
          const selected = status === option;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              disabled={phase === 'created'}
              onPress={() => setStatus(option)}
              style={[
                styles.statusPill,
                {
                  backgroundColor: selected ? colors.primary : colors.inputBg,
                },
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: selected ? colors.textOnPrimary : colors.text },
                ]}
              >
                {option === 'draft' ? 'Save as Draft' : 'Publish Active'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {errorMsg && (
        <Text style={[styles.errorText, { color: colors.error }]}>
          {errorMsg}
        </Text>
      )}

      {phase === 'created' && createdProduct ? (
        <View style={styles.successBox}>
          <Text style={[styles.successText, { color: colors.success }]}>
            {createdProduct.name} saved (
            {createdProduct.outcome === 'replay'
              ? 'recovered'
              : createdProduct.status}
            ).
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              onDismissSheet();
              router.push(
                `/(admin)/product/${createdProduct.productId}` as never
              );
            }}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              Open Product
            </Text>
          </Pressable>
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          disabled={phase === 'submitting'}
          onPress={() => void handleCreate()}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          {phase === 'submitting' ? (
            <ActivityIndicator color={colors.textOnPrimary} size="small" />
          ) : (
            <Text style={[styles.primaryText, { color: colors.textOnPrimary }]}>
              {phase === 'error' ? 'Retry Create Product' : 'Create Product'}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}
