'use client';

import type {
  ConditionLabelPreset,
  SeoTitleSeparator,
  StorefrontBrandSettings,
} from '@baci/shared';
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
import { cn } from '@/lib/utils';

export type BrandVoiceAgentFieldErrors = Partial<
  Record<keyof StorefrontBrandSettings, string>
> & {
  _form?: string;
};

interface BrandVoiceAgentFieldsProps {
  value: StorefrontBrandSettings;
  errors?: BrandVoiceAgentFieldErrors;
  onChange: (next: StorefrontBrandSettings) => void;
}

const SELECT_CLASS_NAME =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

export function BrandVoiceAgentFields({
  value,
  errors,
  onChange,
}: BrandVoiceAgentFieldsProps) {
  const updateField = <K extends keyof StorefrontBrandSettings>(
    field: K,
    nextValue: StorefrontBrandSettings[K]
  ) => {
    onChange({
      ...value,
      [field]: nextValue,
    });
  };

  const allowAgentDiscovery = value.allow_agent_discovery ?? true;

  return (
    <Card
      id="brand-voice-agent-settings"
      data-testid="brand-voice-agent-fields"
      className="glass"
    >
      <CardHeader>
        <CardTitle>Brand voice &amp; AI discovery</CardTitle>
        <CardDescription>
          Customize storefront search title formatting, condition labels,
          shopping assistant copy, and AI agent discovery metadata.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {errors?._form ? (
          <p role="alert" className="text-sm text-destructive">
            {errors._form}
          </p>
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="brand_seo_title_separator">
              SEO title separator
            </Label>
            <select
              id="brand_seo_title_separator"
              className={SELECT_CLASS_NAME}
              value={value.seo_title_separator ?? ''}
              aria-invalid={Boolean(errors?.seo_title_separator)}
              onChange={(event) => {
                const selected = event.target.value;
                updateField(
                  'seo_title_separator',
                  selected ? (selected as SeoTitleSeparator) : undefined
                );
              }}
            >
              <option value="">Platform default (|)</option>
              <option value="|">Pipe (|)</option>
              <option value="—">Em dash (—)</option>
              <option value="-">Hyphen (-)</option>
            </select>
            {errors?.seo_title_separator && (
              <span role="alert" className="text-destructive text-sm">
                {errors.seo_title_separator}
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="brand_condition_label_preset">
              Product condition labels
            </Label>
            <select
              id="brand_condition_label_preset"
              className={SELECT_CLASS_NAME}
              value={value.condition_label_preset ?? ''}
              aria-invalid={Boolean(errors?.condition_label_preset)}
              onChange={(event) => {
                const selected = event.target.value;
                updateField(
                  'condition_label_preset',
                  selected ? (selected as ConditionLabelPreset) : undefined
                );
              }}
            >
              <option value="">Platform default</option>
              <option value="standard">Standard (New, Open Box, Used)</option>
              <option value="nigerian_electronics">
                Nigerian Electronics (Brand New, Open Box, Tested UK Used)
              </option>
            </select>
            {errors?.condition_label_preset && (
              <span role="alert" className="text-destructive text-sm">
                {errors.condition_label_preset}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="brand_assistant_name">Assistant name</Label>
          <Input
            id="brand_assistant_name"
            maxLength={40}
            placeholder="e.g. Shopping Assistant"
            value={value.assistant_name ?? ''}
            aria-invalid={Boolean(errors?.assistant_name)}
            onChange={(event) =>
              updateField('assistant_name', event.target.value)
            }
          />
          {errors?.assistant_name && (
            <span role="alert" className="text-destructive text-sm">
              {errors.assistant_name}
            </span>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="brand_chat_greeting">Chat greeting</Label>
            <Textarea
              id="brand_chat_greeting"
              maxLength={240}
              rows={2}
              placeholder="Hi! How can we help you shop today?"
              value={value.chat_greeting ?? ''}
              aria-invalid={Boolean(errors?.chat_greeting)}
              onChange={(event) =>
                updateField('chat_greeting', event.target.value)
              }
            />
            {errors?.chat_greeting && (
              <span role="alert" className="text-destructive text-sm">
                {errors.chat_greeting}
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="brand_chat_fallback_copy">
              Chat fallback message
            </Label>
            <Textarea
              id="brand_chat_fallback_copy"
              maxLength={280}
              rows={2}
              placeholder="Message shown when the shopping assistant hits a connection issue."
              value={value.chat_fallback_copy ?? ''}
              aria-invalid={Boolean(errors?.chat_fallback_copy)}
              onChange={(event) =>
                updateField('chat_fallback_copy', event.target.value)
              }
            />
            {errors?.chat_fallback_copy && (
              <span role="alert" className="text-destructive text-sm">
                {errors.chat_fallback_copy}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="brand_zero_result_heading">
              Empty search heading
            </Label>
            <Input
              id="brand_zero_result_heading"
              maxLength={120}
              placeholder="e.g. We couldn't find that item in stock right now"
              value={value.zero_result_heading ?? ''}
              aria-invalid={Boolean(errors?.zero_result_heading)}
              onChange={(event) =>
                updateField('zero_result_heading', event.target.value)
              }
            />
            {errors?.zero_result_heading && (
              <span role="alert" className="text-destructive text-sm">
                {errors.zero_result_heading}
              </span>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="brand_zero_result_body">Empty search message</Label>
            <Textarea
              id="brand_zero_result_body"
              maxLength={280}
              rows={2}
              placeholder="Invite shoppers to try another search term or message your team."
              value={value.zero_result_body ?? ''}
              aria-invalid={Boolean(errors?.zero_result_body)}
              onChange={(event) =>
                updateField('zero_result_body', event.target.value)
              }
            />
            {errors?.zero_result_body && (
              <span role="alert" className="text-destructive text-sm">
                {errors.zero_result_body}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="brand_llms_summary">
            AI storefront summary (llms.txt)
          </Label>
          <Textarea
            id="brand_llms_summary"
            maxLength={400}
            rows={3}
            placeholder="Concise summary of your catalog, delivery options, and services for AI shopping agents."
            value={value.llms_summary ?? ''}
            aria-invalid={Boolean(errors?.llms_summary)}
            onChange={(event) =>
              updateField('llms_summary', event.target.value)
            }
          />
          {errors?.llms_summary && (
            <span role="alert" className="text-destructive text-sm">
              {errors.llms_summary}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 p-4">
          <div className="grid gap-1">
            <Label htmlFor="brand_allow_agent_discovery">
              Allow AI agent discovery
            </Label>
            <p
              id="brand_allow_agent_discovery-hint"
              className="text-muted-foreground text-sm"
            >
              Publish llms.txt, markdown mirrors, and /.well-known agent
              discovery files for AI assistants. Storefront browsing and product
              APIs stay active.
            </p>
          </div>
          <button
            id="brand_allow_agent_discovery"
            type="button"
            role="switch"
            aria-checked={allowAgentDiscovery}
            aria-describedby="brand_allow_agent_discovery-hint"
            onClick={() =>
              updateField('allow_agent_discovery', !allowAgentDiscovery)
            }
            className={cn(
              'peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              allowAgentDiscovery ? 'bg-primary' : 'bg-input'
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg ring-0 transition-transform',
                allowAgentDiscovery ? 'translate-x-5' : 'translate-x-0'
              )}
            />
          </button>
        </div>
      </CardContent>
    </Card>
  );
}
