import type { UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { RegisteredAddressFields } from './registered-address-fields';
import type { SettingsFormValues, settingsSchema } from './settings-utils';

type SettingsFormInput = z.input<typeof settingsSchema>;

interface StorefrontProfileFieldsProps {
  form: UseFormReturn<SettingsFormInput, unknown, SettingsFormValues>;
}

export function StorefrontProfileFields({
  form,
}: StorefrontProfileFieldsProps) {
  const { errors } = form.formState;
  const siteTitleValue = form.watch('site_title') ?? '';
  const siteTaglineValue = form.watch('site_tagline') ?? '';

  return (
    <Card
      id="storefront-profile"
      data-testid="storefront-profile"
      className="glass"
    >
      <CardHeader>
        <CardTitle>Storefront profile</CardTitle>
        <CardDescription>
          Help customers and search engines understand your store and contact
          you.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <label className="font-medium text-sm" htmlFor="site_title">
              Storefront title (SEO)
            </label>
            <span className="text-muted-foreground text-xs">
              {siteTitleValue.length}/60
            </span>
          </div>
          <Input
            id="site_title"
            maxLength={60}
            placeholder="e.g. Acme Tech — Phones, Laptops & Accessories"
            aria-invalid={Boolean(errors.site_title)}
            aria-describedby={
              errors.site_title
                ? 'site_title-hint site_title-error'
                : 'site_title-hint'
            }
            {...form.register('site_title')}
          />
          <span id="site_title-hint" className="text-muted-foreground text-sm">
            Shown in Google search results and browser tabs (up to 60
            characters). Describe what you sell instead of generic phrases like
            &ldquo;Official Online Store&rdquo;.
          </span>
          {errors.site_title && (
            <span
              id="site_title-error"
              role="alert"
              className="text-destructive text-sm"
            >
              {errors.site_title.message}
            </span>
          )}
        </div>

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <label className="font-medium text-sm" htmlFor="site_tagline">
              Store tagline
            </label>
            <span className="text-muted-foreground text-xs">
              {siteTaglineValue.length}/90
            </span>
          </div>
          <Input
            id="site_tagline"
            maxLength={90}
            placeholder="e.g. Authentic gadgets, trade-ins & flexible payments"
            aria-invalid={Boolean(errors.site_tagline)}
            aria-describedby={
              errors.site_tagline
                ? 'site_tagline-hint site_tagline-error'
                : 'site_tagline-hint'
            }
            {...form.register('site_tagline')}
          />
          <span
            id="site_tagline-hint"
            className="text-muted-foreground text-sm"
          >
            Short positioning line used in search title fallbacks and storefront
            summaries (up to 90 characters).
          </span>
          {errors.site_tagline && (
            <span
              id="site_tagline-error"
              role="alert"
              className="text-destructive text-sm"
            >
              {errors.site_tagline.message}
            </span>
          )}
        </div>

        <label className="grid gap-2" htmlFor="site_description">
          <span className="font-medium text-sm">Store description</span>
          <Textarea
            id="site_description"
            maxLength={320}
            aria-invalid={Boolean(errors.site_description)}
            aria-describedby={
              errors.site_description ? 'site_description-error' : undefined
            }
            {...form.register('site_description')}
          />
          {errors.site_description && (
            <span
              id="site_description-error"
              role="alert"
              className="text-destructive text-sm"
            >
              {errors.site_description.message}
            </span>
          )}
        </label>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-2" htmlFor="support_email">
            <span className="font-medium text-sm">Public support email</span>
            <Input
              id="support_email"
              type="email"
              aria-invalid={Boolean(errors.support_email)}
              aria-describedby={
                errors.support_email ? 'support_email-error' : undefined
              }
              {...form.register('support_email')}
            />
            {errors.support_email && (
              <span
                id="support_email-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {errors.support_email.message}
              </span>
            )}
          </label>
          <label className="grid gap-2" htmlFor="support_phone">
            <span className="font-medium text-sm">Public support phone</span>
            <Input
              id="support_phone"
              type="tel"
              aria-invalid={Boolean(errors.support_phone)}
              aria-describedby={
                errors.support_phone ? 'support_phone-error' : undefined
              }
              {...form.register('support_phone')}
            />
            {errors.support_phone && (
              <span
                id="support_phone-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {errors.support_phone.message}
              </span>
            )}
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-2">
            <label className="font-medium text-sm" htmlFor="phone">
              Business phone (used for courier pickups)
            </label>
            <Input
              id="phone"
              type="tel"
              autoComplete="tel"
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={
                errors.phone ? 'phone-hint phone-error' : 'phone-hint'
              }
              {...form.register('phone')}
            />
            <span id="phone-hint" className="text-muted-foreground text-sm">
              Couriers call this number to collect your orders. Enter the full
              number with its country code, for example +234 801 234 5678.
            </span>
            {errors.phone && (
              <span
                id="phone-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {errors.phone.message}
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <label
              className="font-medium text-sm"
              htmlFor="social_media_twitter"
            >
              X (Twitter) handle
            </label>
            <Input
              id="social_media_twitter"
              maxLength={255}
              placeholder="@yourstore"
              aria-invalid={Boolean(errors.social_media_twitter)}
              aria-describedby={
                errors.social_media_twitter
                  ? 'social_media_twitter-hint social_media_twitter-error'
                  : 'social_media_twitter-hint'
              }
              {...form.register('social_media_twitter')}
            />
            <span
              id="social_media_twitter-hint"
              className="text-muted-foreground text-sm"
            >
              Used for X/Twitter cards when customers share your storefront
              links.
            </span>
            {errors.social_media_twitter && (
              <span
                id="social_media_twitter-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {errors.social_media_twitter.message}
              </span>
            )}
          </div>
        </div>

        <RegisteredAddressFields form={form} />
      </CardContent>
    </Card>
  );
}
