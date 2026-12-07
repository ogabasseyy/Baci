'use client';

import { normalizeStorefrontBrandSettings } from '@baci/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FaviconUpload } from '@/app/dashboard/settings/favicon-upload';
import { DashboardAdUnit } from '@/components/dashboard/dashboard-ad-unit';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { useMerchant } from '@/hooks/use-merchant-client';
import { useToast } from '@/hooks/use-toast';
import type { CachedMerchant, HeroSlide } from '@/lib/cached-data';
import { BrandVoiceAgentFields } from './brand-voice-agent-fields';
import { BrandingCard } from './branding-card';
import { HeroCarouselCard } from './hero-carousel-card';
import { createBrandColorHandlers } from './save-brand-colors';
import { saveSettings } from './save-settings';
import { uploadLogoWithColors } from './settings-logo-upload';
import { buildSocialMediaDraft } from './settings-social-media-draft';
import {
  createSettingsSchema,
  type SettingsFormValues,
  type settingsSchema,
} from './settings-utils';
import { SocialMediaCard } from './social-media-card';
import { StoreFeaturesCard } from './store-features-card';
import { StorefrontProfileFields } from './storefront-profile-fields';
import {
  applyPartialSaveToProfileForm,
  getStorefrontProfileValues,
} from './storefront-profile-values';
import { useBrandSettingsDraft } from './use-brand-settings-draft';
import { useSocialMediaDraftSync } from './use-social-media-draft-sync';
import {
  type StorefrontProfileBaseline,
  useStorefrontProfileBaselineRefresh,
} from './use-storefront-profile-baseline-refresh';

export interface SettingsFormProps {
  initialMerchant: CachedMerchant;
  initialBlogEnabled: boolean;
}

export function SettingsFormContents({
  initialMerchant,
  initialBlogEnabled,
}: SettingsFormProps) {
  const { toast } = useToast();
  const { reloadMerchant, updateMerchant } = useMerchant();
  const [merchantState, setMerchantState] = useState(initialMerchant);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const saveGenerationRef = useRef(0);
  const profileDraftRevisionRef = useRef(0);
  const heroDraftRevisionRef = useRef(0);
  const profileBaselineMerchantIdRef = useRef(initialMerchant.id);
  const [isUploading, setIsUploading] = useState(false);
  const [, startTransition] = useTransition();
  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>(
    initialMerchant.hero_slides || []
  );
  const [heroSlidesEdited, setHeroSlidesEdited] = useState(false);
  const brandDraft = useBrandSettingsDraft(
    initialMerchant.storefront_brand_settings
  );
  const socialSync = useSocialMediaDraftSync(initialMerchant);
  const profileBaselineRef = useRef<StorefrontProfileBaseline>({
    ...getStorefrontProfileValues(initialMerchant),
    storefront_brand_settings: normalizeStorefrontBrandSettings(
      initialMerchant.storefront_brand_settings
    ),
    updated_at: initialMerchant.updated_at,
  });
  const form = useForm<
    z.input<typeof settingsSchema>,
    unknown,
    SettingsFormValues
  >({
    // Validates against the baseline the save compares with, read at
    // validation time, so an untouched legacy phone never blocks a save.
    resolver: (values, context, options) =>
      zodResolver(createSettingsSchema(profileBaselineRef.current))(
        values,
        context,
        options
      ),
    defaultValues: getStorefrontProfileValues(initialMerchant),
  });
  const refreshProfileBaseline = useStorefrontProfileBaselineRefresh({
    activeMerchantIdRef: profileBaselineMerchantIdRef,
    form,
    profileBaselineRef,
  });
  useEffect(() => {
    return () => {
      saveGenerationRef.current += 1;
    };
  }, []);
  useEffect(() => {
    const subscription = form.watch((_values, { name }) => {
      if (name) profileDraftRevisionRef.current += 1;
    });
    return () => subscription.unsubscribe();
  }, [form]);
  const hasUnsavedDraftEdits =
    isDirty ||
    form.formState.isDirty ||
    socialSync.edits !== null ||
    heroSlidesEdited ||
    brandDraft.edited;
  const [prevInitialMerchant, setPrevInitialMerchant] =
    useState(initialMerchant);
  const selectedMerchantChanged = initialMerchant.id !== prevInitialMerchant.id;
  if (
    initialMerchant !== prevInitialMerchant &&
    (selectedMerchantChanged || !hasUnsavedDraftEdits)
  ) {
    setPrevInitialMerchant(initialMerchant);
    setMerchantState(initialMerchant);
    setIsDirty(false);
    setHeroSlides(initialMerchant.hero_slides || []);
    setHeroSlidesEdited(false);
    const nextBrandSettings = brandDraft.reset(
      initialMerchant.storefront_brand_settings
    );
    socialSync.resetForMerchant(initialMerchant);
    profileDraftRevisionRef.current = 0;
    heroDraftRevisionRef.current = 0;
    profileBaselineMerchantIdRef.current = initialMerchant.id;
    profileBaselineRef.current = {
      ...getStorefrontProfileValues(initialMerchant),
      storefront_brand_settings: nextBrandSettings,
      updated_at: initialMerchant.updated_at,
    };
    form.reset(getStorefrontProfileValues(initialMerchant));
  }
  const handleLogoUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      void uploadLogoWithColors({
        dataUri: reader.result as string,
        merchantId: initialMerchant.id,
        previousState: merchantState,
        updateMerchant,
        toast,
        setMerchantState,
        setIsUploading,
        startTransition,
        onMerchantMutationSaved: refreshProfileBaseline,
      });
    };
    reader.readAsDataURL(file);
  };
  const { handleColorChange, handleShuffleColors } = createBrandColorHandlers({
    brandColors: merchantState.brand_colors,
    merchantId: initialMerchant.id,
    updateMerchant,
    refreshProfileBaseline,
    setMerchantState,
    setIsDirty,
    startTransition,
    toast,
  });
  async function onSubmit(data: SettingsFormValues) {
    if (!brandDraft.validateForSubmit()) return;
    const saveGeneration = ++saveGenerationRef.current;
    const profileDraftRevision = profileDraftRevisionRef.current;
    const socialRevisions = socialSync.captureRevisions();
    const heroDraftRevision = heroDraftRevisionRef.current;
    const brandDraftRevision = brandDraft.getRevision();
    const result = await saveSettings({
      brandSettings: brandDraft.value,
      brandSettingsEdited: brandDraft.edited,
      data,
      heroSlides,
      heroSlidesEdited,
      merchantId: initialMerchant.id,
      profileBaseline: profileBaselineRef.current,
      socialMedia: socialSync.edits,
      updateMerchant,
      reloadMerchant,
      isCurrentSave: () => saveGeneration === saveGenerationRef.current,
      toast,
      setIsSaving,
    });
    if (result.snapshot && saveGeneration === saveGenerationRef.current) {
      const previousBaseline = profileBaselineRef.current;
      const savedSnapshot = result.snapshot;
      profileBaselineRef.current = savedSnapshot;
      if (
        result.heroSaved &&
        heroDraftRevision === heroDraftRevisionRef.current
      ) {
        setHeroSlidesEdited(false);
      }
      if (result.brandSettingsSaved) {
        brandDraft.adoptSaved(
          savedSnapshot.storefront_brand_settings,
          brandDraftRevision
        );
      }
      if (result.socialSaved) {
        socialSync.adoptSavedSocial(
          socialRevisions,
          savedSnapshot.social_media,
          savedSnapshot.social_media_twitter
        );
      }
      if (profileDraftRevision === profileDraftRevisionRef.current) {
        applyPartialSaveToProfileForm({
          form,
          previousBaseline,
          result: { ...result, snapshot: savedSnapshot },
          submittedData: data,
        });
      }
    }
  }
  return (
    <Form {...form}>
      <form
        onSubmit={(event) => {
          void form.handleSubmit(onSubmit)(event);
        }}
        className="grid gap-6"
      >
        <BrandingCard
          merchantState={merchantState}
          brandColors={merchantState.brand_colors ?? undefined}
          isUploading={isUploading}
          onLogoUpload={handleLogoUpload}
          onColorChange={handleColorChange}
          onShuffleColors={handleShuffleColors}
        />
        <StoreFeaturesCard
          initialBlogEnabled={initialBlogEnabled}
          merchantId={merchantState.id}
        />
        <StorefrontProfileFields form={form} />
        <BrandVoiceAgentFields
          value={brandDraft.value}
          errors={brandDraft.errors}
          onChange={brandDraft.update}
        />
        <Card className="glass">
          <CardHeader>
            <CardTitle>Favicon</CardTitle>
            <CardDescription>
              Upload a custom favicon for your storefront browser tabs and
              bookmarks.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FaviconUpload
              merchantId={initialMerchant.id}
              onMerchantMutationSaved={refreshProfileBaseline}
            />
          </CardContent>
        </Card>
        <DashboardAdUnit variant="horizontal" />
        <HeroCarouselCard
          slides={heroSlides}
          onSlidesChange={(slides) => {
            heroDraftRevisionRef.current += 1;
            setHeroSlides(slides);
            setHeroSlidesEdited(true);
          }}
        />
        <SocialMediaCard
          initialSocialMedia={buildSocialMediaDraft(initialMerchant)}
          merchantId={initialMerchant.id}
          onMerchantMutationSaved={refreshProfileBaseline}
          onSocialMediaChange={socialSync.handleSocialMediaChange}
          syncState={socialSync.syncState}
        />
        <div className="flex justify-end">
          <Button type="submit" disabled={isSaving}>
            {isSaving && (
              <Loader2 className="mr-2 size-4 motion-safe:animate-spin" />
            )}
            Save Changes
          </Button>
        </div>
      </form>
    </Form>
  );
}
