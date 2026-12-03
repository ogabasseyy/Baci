// Google Publisher Tag (GPT) type declarations
declare namespace googletag {
  interface Slot {
    addService(service: PubAdsService): Slot;
    defineSizeMapping(sizeMapping: SizeMappingArray): Slot;
    getId(): string;
    get(name: string): string | null;
    set(name: string, value: string): Slot;
    setTargeting?(key: string, value: string | string[]): Slot;
  }

  interface SizeMappingBuilder {
    addSize(
      viewport: [number, number],
      size: [number, number] | [number, number][]
    ): SizeMappingBuilder;
    build(): SizeMappingArray;
  }

  type SizeMappingArray = Array<{
    viewport: [number, number];
    sizes: [number, number][];
  }>;

  interface PubAdsService {
    // biome-ignore lint/suspicious/noExplicitAny: External GPT library event type
    addEventListener(eventName: string, callback: (event: any) => void): void;
    clearTargeting?(key?: string): PubAdsService;
    refresh(slots?: Slot[]): void;
    enableSingleRequest(): void;
    collapseEmptyDivs(collapseBeforeAdFetch?: boolean): void;
    setTargeting(key: string, value: string | string[]): PubAdsService;
  }

  type CollapseDivBehavior = 'DISABLED' | 'BEFORE_FETCH' | 'ON_NO_FILL' | null;

  interface PublisherProvidedTaxonomy {
    values: string[];
  }

  interface PublisherProvidedSignalsConfig {
    taxonomies?: {
      IAB_CONTENT_2_2?: PublisherProvidedTaxonomy;
    } | null;
  }

  interface PageSettingsConfig {
    collapseDiv?: CollapseDivBehavior;
    pps?: PublisherProvidedSignalsConfig | null;
    singleRequest?: boolean | null;
    targeting?: Record<string, string | string[] | null> | null;
  }

  type OutOfPageFormatValue = number | string;

  interface CommandArray {
    push(fn: () => void): number;
  }

  const cmd: CommandArray;
  const enums:
    | {
        OutOfPageFormat?: {
          BOTTOM_ANCHOR?: OutOfPageFormatValue;
          INTERSTITIAL?: OutOfPageFormatValue;
        };
      }
    | undefined;
  function defineSlot(
    path: string,
    sizes: [number, number] | [number, number][],
    id: string
  ): Slot | null;
  function defineOutOfPageSlot(
    path: string,
    format: OutOfPageFormatValue
  ): Slot | null;
  function pubads(): PubAdsService;
  function display(idOrSlot: string | Element | Slot): void;
  function destroySlots(slots: Slot[]): boolean;
  function sizeMapping(): SizeMappingBuilder;
  function setConfig(config: PageSettingsConfig): void;
  function enableServices(): void;
}

interface Window {
  googletag: typeof googletag & { cmd: googletag.CommandArray };
}
