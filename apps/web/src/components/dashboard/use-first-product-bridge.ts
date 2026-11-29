'use client';

import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { autofillProductDetails } from '@/ai/flows/autofill-product-details';
import { getCountryByCode } from '@/lib/countries';
import { readProductPhotoFile } from './read-product-photo-file';
import { submitFirstProduct } from './submit-first-product';

interface UseFirstProductBridgeOptions {
  merchantId: string;
  businessName?: string | null;
  businessType?: string | null;
  country?: string | null;
  onDismiss: () => void;
  onProductCreated: () => void;
}

export function useFirstProductBridge({
  merchantId,
  businessName,
  businessType,
  country,
  onDismiss,
  onProductCreated,
}: UseFirstProductBridgeOptions) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setNameState] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [description, setDescriptionState] = useState('');
  const defaultBrand = businessName?.trim() || '';
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState(defaultBrand);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [isReadingPhoto, setIsReadingPhoto] = useState(false);
  const [isAutofilling, setIsAutofilling] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [createdProductName, setCreatedProductName] = useState<string | null>(
    null
  );

  const nameRef = useRef(name);
  const descriptionRef = useRef(description);
  const autofillRequestIdRef = useRef(0);
  const photoRequestIdRef = useRef(0);

  const currencySymbol =
    (country ? getCountryByCode(country)?.currencySymbol : null) || '₦';

  function setName(value: string) {
    nameRef.current = value;
    setNameState(value);
    setCategory('');
    setBrand(defaultBrand);
  }

  function setDescription(value: string) {
    descriptionRef.current = value;
    setDescriptionState(value);
  }

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const requestId = ++photoRequestIdRef.current;
    setErrorMessage(null);
    setPhotoDataUrl(null);
    setIsReadingPhoto(true);
    try {
      const dataUrl = await readProductPhotoFile(file);
      if (photoRequestIdRef.current !== requestId) return;
      setPhotoDataUrl(dataUrl);
    } catch (error) {
      if (photoRequestIdRef.current !== requestId) return;
      event.target.value = '';
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Could not load image preview. Please try another file.'
      );
    } finally {
      if (photoRequestIdRef.current === requestId) {
        setIsReadingPhoto(false);
      }
    }
  }

  async function handleAutofill() {
    const trimmedName = nameRef.current.trim();
    if (!trimmedName) {
      setErrorMessage(
        'Enter a product name first so AI can write the details.'
      );
      return;
    }
    const requestId = ++autofillRequestIdRef.current;
    const requestedDescription = descriptionRef.current;
    setErrorMessage(null);
    setIsAutofilling(true);
    try {
      const result = await autofillProductDetails({
        productName: trimmedName,
        businessType: businessType || 'general',
      });
      if (
        autofillRequestIdRef.current !== requestId ||
        nameRef.current.trim() !== trimmedName
      ) {
        return;
      }
      if (result.details.suggestedName) {
        nameRef.current = result.details.suggestedName;
        setNameState(result.details.suggestedName);
      }
      if (
        result.details.description &&
        descriptionRef.current === requestedDescription
      ) {
        setDescription(result.details.description);
      }
      if (result.details.category) setCategory(result.details.category);
      if (result.details.brand) setBrand(result.details.brand);
    } catch {
      if (autofillRequestIdRef.current !== requestId) return;
      setErrorMessage(
        'AI autofill is unavailable right now. You can still publish your product directly.'
      );
    } finally {
      if (autofillRequestIdRef.current === requestId) {
        setIsAutofilling(false);
      }
    }
  }

  function handleDismiss() {
    if (isSubmitting) return;
    onDismiss();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isReadingPhoto) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const created = await submitFirstProduct({
        merchantId,
        name,
        priceText: price,
        stockText: stock,
        description,
        category,
        brand,
        businessName,
        photoDataUrl,
      });
      setCreatedProductName(created);
      onProductCreated();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Could not publish product. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return {
    fileInputRef,
    name,
    setName,
    price,
    setPrice,
    stock,
    setStock,
    description,
    setDescription,
    photoDataUrl,
    isReadingPhoto,
    isAutofilling,
    isSubmitting,
    errorMessage,
    createdProductName,
    currencySymbol,
    handlePhotoChange,
    handleAutofill,
    handleDismiss,
    handleSubmit,
  };
}
