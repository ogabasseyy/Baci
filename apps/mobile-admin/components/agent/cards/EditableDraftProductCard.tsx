import type {
  CreateAgentProductResponse,
  ProductDraft,
} from '@baci/shared/contracts';
import { useQueryClient } from '@tanstack/react-query';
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
  pickAgentPhoto,
  type UploadedAgentImageRef,
  uploadAgentProductPhotoOnce,
} from '@/hooks/agent/agent-photo-attach';
import { invalidateMerchantAgentProductQueries } from '@/hooks/agent/invalidate-agent-queries';
import { usePersistedAgentDraft } from '@/hooks/agent/usePersistedAgentDraft';
import { useTheme } from '@/hooks/useTheme';
import type { AttachedAgentPhoto } from '@/stores/agent-store';
import { agentCardStyles as styles } from './agent-card-styles';
import {
  resolveInitialProductDraft,
  validateProductDraftInputs,
} from './draft-card-initial';

interface EditableDraftProductCardProps {
  draft: ProductDraft;
  draftKey?: string;
  merchantId: string;
  attachedPhoto: AttachedAgentPhoto | null;
  onDismissSheet: () => void;
}

export function EditableDraftProductCard({
  draft,
  draftKey,
  merchantId,
  attachedPhoto,
  onDismissSheet,
}: EditableDraftProductCardProps) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const stableKey = draftKey ?? `product:${draft.name}:${draft.price}`;
  const uploadedImageRef = useRef<UploadedAgentImageRef | null>(null);
  const {
    phase,
    errorMsg,
    setErrorMsg,
    result: createdProduct,
    hasFrozenSubmission,
    frozenPayload,
    submit,
  } = usePersistedAgentDraft<CreateAgentProductResponse>({
    merchantId,
    draftKey: stableKey,
    endpoint: '/api/merchant/agent/actions/create-product',
    onSuccess: (response) =>
      invalidateMerchantAgentProductQueries(queryClient, response.productId),
  });

  const [reattachedPhoto, setReattachedPhoto] =
    useState<AttachedAgentPhoto | null>(null);
  const effectivePhoto = attachedPhoto ?? reattachedPhoto;
  const requiresPhotoReattach = Boolean(
    draft.hasPhotoAttached &&
      !effectivePhoto &&
      !hasFrozenSubmission &&
      phase !== 'created'
  );
  const isLocked =
    phase === 'created' || phase === 'submitting' || hasFrozenSubmission;
  const initial = resolveInitialProductDraft(draft, frozenPayload);
  const [name, setName] = useState(initial.name);
  const [priceText, setPriceText] = useState(initial.priceText);
  const [stockText, setStockText] = useState(initial.stockText);
  const [description, setDescription] = useState(initial.description);
  const [status, setStatus] = useState<'draft' | 'active'>(initial.status);

  const handleCreate = async () => {
    const parsed = validateProductDraftInputs(name, priceText, stockText);
    if (!parsed || phase === 'submitting' || phase === 'created') {
      setErrorMsg('Enter a valid product name, price, and stock quantity.');
      return;
    }

    if (requiresPhotoReattach) {
      setErrorMsg('Reattach the product photo before creating this listing.');
      return;
    }

    await submit(async (idempotencyKey) => {
      const imageUrls: string[] = [];
      if (effectivePhoto) {
        const uploaded = await uploadAgentProductPhotoOnce({
          merchantId,
          idempotencyKey,
          photo: effectivePhoto,
          cachedRef: uploadedImageRef.current,
        });
        uploadedImageRef.current = uploaded;
        imageUrls.push(uploaded.publicUrl);
      }

      return {
        idempotencyKey,
        name: name.trim(),
        description: description.trim(),
        price: parsed.price,
        compareAtPrice: draft.compareAtPrice ?? null,
        costPrice: draft.costPrice ?? null,
        stockQuantity: parsed.stockQuantity,
        manageStock: draft.manageStock,
        lowStockThreshold: draft.lowStockThreshold,
        sku: draft.sku ?? null,
        brand: draft.brand ?? null,
        categoryId: draft.categoryId ?? null,
        condition: draft.condition,
        status,
        imageUrls,
      };
    }, 'Product creation failed. Tap Retry.');
  };

  const inputStyle = [
    styles.input,
    {
      backgroundColor: colors.inputBg,
      borderColor: colors.border,
      color: colors.text,
    },
  ];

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
        {effectivePhoto && (
          <Text style={[styles.badge, { color: colors.success }]}>
            Photo ready
          </Text>
        )}
        {requiresPhotoReattach && (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void pickAgentPhoto('library').then((picked) => {
                if (picked) {
                  setReattachedPhoto(picked);
                  setErrorMsg(null);
                }
              });
            }}
          >
            <Text style={[styles.badge, { color: colors.warning }]}>
              Reattach photo
            </Text>
          </Pressable>
        )}
      </View>

      <TextInput
        editable={!isLocked}
        onChangeText={setName}
        placeholder="Product name"
        placeholderTextColor={colors.placeholder}
        style={inputStyle}
        value={name}
      />

      <View style={styles.rowInputs}>
        <TextInput
          editable={!isLocked}
          keyboardType="decimal-pad"
          onChangeText={setPriceText}
          placeholder={`Price (${draft.currency})`}
          placeholderTextColor={colors.placeholder}
          style={[inputStyle, styles.halfInput]}
          value={priceText}
        />
        <TextInput
          editable={!isLocked}
          keyboardType="number-pad"
          onChangeText={setStockText}
          placeholder="Stock qty"
          placeholderTextColor={colors.placeholder}
          style={[inputStyle, styles.halfInput]}
          value={stockText}
        />
      </View>

      <TextInput
        editable={!isLocked}
        multiline
        numberOfLines={2}
        onChangeText={setDescription}
        placeholder="Short description"
        placeholderTextColor={colors.placeholder}
        style={inputStyle}
        value={description}
      />

      <View style={styles.pillRow}>
        {(['draft', 'active'] as const).map((option) => {
          const selected = status === option;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              disabled={isLocked}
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
              {phase === 'error' || hasFrozenSubmission
                ? 'Retry Create Product'
                : 'Create Product'}
            </Text>
          )}
        </Pressable>
      )}
    </View>
  );
}
