'use client';

import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  PackagePlus,
  Sparkles,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { autofillProductDetails } from '@/ai/flows/autofill-product-details';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getCountryByCode } from '@/lib/countries';
import { FirstProductSuccessCard } from './first-product-success-card';
import {
  readProductPhotoFile,
  submitFirstProduct,
} from './submit-first-product';

interface FirstProductBridgeProps {
  merchantId: string;
  businessName?: string | null;
  businessType?: string | null;
  country?: string | null;
  onDismiss: () => void;
  onProductCreated: () => void;
}

export function FirstProductBridge({
  merchantId,
  businessName,
  businessType,
  country,
  onDismiss,
  onProductCreated,
}: FirstProductBridgeProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState(businessName?.trim() || '');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [isAutofilling, setIsAutofilling] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [createdProductName, setCreatedProductName] = useState<string | null>(
    null
  );

  const currencySymbol =
    (country ? getCountryByCode(country)?.currencySymbol : null) || '₦';

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setPhotoDataUrl(null);
    try {
      setPhotoDataUrl(await readProductPhotoFile(file));
    } catch (error) {
      event.target.value = '';
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Could not load image preview. Please try another file.'
      );
    }
  }

  async function handleAutofill() {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage(
        'Enter a product name first so AI can write the details.'
      );
      return;
    }
    setErrorMessage(null);
    setIsAutofilling(true);
    try {
      const result = await autofillProductDetails({
        productName: trimmedName,
        businessType: businessType || 'general',
      });
      if (result.details.suggestedName) setName(result.details.suggestedName);
      if (result.details.description)
        setDescription(result.details.description);
      if (result.details.category) setCategory(result.details.category);
      if (result.details.brand) setBrand(result.details.brand);
    } catch {
      setErrorMessage(
        'AI autofill is unavailable right now. You can still publish your product directly.'
      );
    } finally {
      setIsAutofilling(false);
    }
  }

  function handleDismiss() {
    if (isSubmitting) return;
    onDismiss();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

  if (createdProductName) {
    return (
      <FirstProductSuccessCard
        merchantId={merchantId}
        onDismiss={onDismiss}
        productName={createdProductName}
      />
    );
  }

  return (
    <Card
      className="mb-6 border-primary/25 bg-card"
      data-merchant-id={merchantId}
    >
      <CardHeader className="flex flex-row items-start justify-between gap-4 pb-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 font-medium text-primary text-xs">
            <PackagePlus aria-hidden="true" className="size-3.5" />
            Quick Start
          </div>
          <CardTitle className="text-lg">
            Add your first product in 15 seconds
          </CardTitle>
          <CardDescription>
            List one item now to unlock store publishing and share your store
            link with customers.
          </CardDescription>
        </div>
        <Button
          aria-label="Dismiss first product quick start"
          disabled={isSubmitting}
          onClick={handleDismiss}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X className="size-4" />
        </Button>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="first-product-name">Product name</Label>
              <div className="flex gap-2">
                <Input
                  id="first-product-name"
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Ankara Maxi Dress or iPhone 15 Pro"
                  required
                  value={name}
                />
                <Button
                  disabled={isAutofilling || isSubmitting}
                  onClick={handleAutofill}
                  type="button"
                  variant="outline"
                >
                  {isAutofilling ? (
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1.5 size-4" />
                  )}
                  AI Fill
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="first-product-price">
                Price ({currencySymbol})
              </Label>
              <Input
                id="first-product-price"
                inputMode="decimal"
                min="0.01"
                onChange={(e) => setPrice(e.target.value)}
                placeholder="25000"
                required
                step="any"
                type="number"
                value={price}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="first-product-stock">Stock</Label>
              <Input
                id="first-product-stock"
                inputMode="numeric"
                min="0"
                onChange={(e) => setStock(e.target.value)}
                placeholder="e.g. 5"
                required
                step="1"
                type="number"
                value={stock}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="first-product-description">
                Short description (optional)
              </Label>
              <Textarea
                id="first-product-description"
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Click AI Fill above or write 1–2 sentences about this product."
                rows={2}
                value={description}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="first-product-photo">Photo (optional)</Label>
              <input
                accept="image/*"
                className="sr-only"
                id="first-product-photo"
                onChange={handlePhotoChange}
                ref={fileInputRef}
                type="file"
              />
              <Button
                className="h-[62px] w-full justify-center border-dashed"
                disabled={isSubmitting}
                onClick={() => fileInputRef.current?.click()}
                type="button"
                variant="outline"
              >
                {photoDataUrl ? (
                  <span className="flex items-center gap-2 text-xs">
                    <CheckCircle2 className="size-4 text-emerald-600" />
                    Photo ready (change)
                  </span>
                ) : (
                  <span className="flex items-center gap-2 text-xs">
                    <ImagePlus className="size-4" />
                    Upload photo
                  </span>
                )}
              </Button>
            </div>
          </div>
          {errorMessage && (
            <p className="text-destructive text-sm" role="alert">
              {errorMessage}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Link
              className="text-muted-foreground text-xs underline-offset-4 hover:underline"
              href="/dashboard/products/add"
            >
              Need variants or SKU options? Open full product form
            </Link>
            <div className="flex items-center gap-2">
              <Button
                disabled={isSubmitting}
                onClick={handleDismiss}
                size="sm"
                type="button"
                variant="ghost"
              >
                Skip for now
              </Button>
              <Button disabled={isSubmitting} size="sm" type="submit">
                {isSubmitting && (
                  <Loader2 className="mr-1.5 size-4 animate-spin" />
                )}
                Publish First Product
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
