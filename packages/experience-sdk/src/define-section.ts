import { type ComponentType, createElement, type ReactElement } from 'react';

const SECTION_TYPE_RE = /^[a-z][a-z0-9-]{0,63}$/;

export interface SectionRenderContext<
  TSettings extends Record<string, unknown>,
> {
  settings: TSettings;
  merchantSlug: string;
  pathname: string;
}

export interface StorefrontSectionDefinition<
  TType extends string = string,
  TSettings extends Record<string, unknown> = Record<string, unknown>,
> {
  type: TType;
  label: string;
  defaultSettings: TSettings;
  parseSettings?: (raw: unknown) => TSettings;
  Component: ComponentType<SectionRenderContext<TSettings>>;
}

export interface AnyDefinedStorefrontSection {
  readonly type: string;
  readonly label: string;
  render(
    rawSettings: unknown,
    merchantSlug: string,
    pathname: string
  ): ReactElement;
}

export type DefinedStorefrontSection<
  TType extends string,
  TSettings extends Record<string, unknown>,
> = Readonly<StorefrontSectionDefinition<TType, TSettings>> &
  AnyDefinedStorefrontSection;

function hasCompatibleSettingValue(
  defaultValue: unknown,
  candidateValue: unknown
): boolean {
  if (candidateValue === undefined) return false;
  if (defaultValue === null) return candidateValue === null;
  if (Array.isArray(defaultValue)) return Array.isArray(candidateValue);
  if (typeof defaultValue === 'object') {
    return (
      candidateValue !== null &&
      typeof candidateValue === 'object' &&
      !Array.isArray(candidateValue)
    );
  }
  return typeof candidateValue === typeof defaultValue;
}

export function resolveSectionSettings<
  TType extends string,
  TSettings extends Record<string, unknown>,
>(
  section: Pick<
    StorefrontSectionDefinition<TType, TSettings>,
    'defaultSettings' | 'parseSettings'
  >,
  rawSettings: unknown
): TSettings {
  if (rawSettings === undefined || rawSettings === null) {
    return { ...section.defaultSettings };
  }
  if (section.parseSettings) {
    try {
      return section.parseSettings(rawSettings);
    } catch {
      return { ...section.defaultSettings };
    }
  }
  if (typeof rawSettings === 'object' && !Array.isArray(rawSettings)) {
    const merged: Record<string, unknown> = { ...section.defaultSettings };
    const candidate = rawSettings as Record<string, unknown>;
    for (const [key, defaultVal] of Object.entries(section.defaultSettings)) {
      if (
        Object.hasOwn(candidate, key) &&
        hasCompatibleSettingValue(defaultVal, candidate[key])
      ) {
        merged[key] = candidate[key];
      }
    }
    return merged as TSettings;
  }
  return { ...section.defaultSettings };
}

/**
 * Defines a schema-backed storefront section for composable and full-code
 * storefronts while keeping settings parsing safe during SSR and hydration.
 */
export function defineSection<
  TType extends string,
  TSettings extends Record<string, unknown>,
>(
  definition: StorefrontSectionDefinition<TType, TSettings>
): DefinedStorefrontSection<TType, TSettings> {
  if (!SECTION_TYPE_RE.test(definition.type)) {
    throw new Error(
      `Invalid section type "${definition.type}": expected lowercase kebab-case identifier`
    );
  }
  const trimmedLabel = definition.label.trim();
  if (!trimmedLabel || trimmedLabel.length > 120) {
    throw new Error(
      `Invalid section label for "${definition.type}": expected 1..120 characters`
    );
  }
  const capturedType = definition.type;
  const capturedComponent = definition.Component;
  const capturedParseSettings = definition.parseSettings;
  const frozenDefaults = Object.freeze({ ...definition.defaultSettings });
  return Object.freeze({
    type: capturedType,
    label: trimmedLabel,
    defaultSettings: frozenDefaults,
    ...(capturedParseSettings ? { parseSettings: capturedParseSettings } : {}),
    Component: capturedComponent,
    render(rawSettings: unknown, merchantSlug: string, pathname: string) {
      const settings = resolveSectionSettings(
        {
          defaultSettings: frozenDefaults,
          parseSettings: capturedParseSettings,
        },
        rawSettings
      );
      return createElement(capturedComponent, {
        settings,
        merchantSlug,
        pathname,
      });
    },
  });
}
