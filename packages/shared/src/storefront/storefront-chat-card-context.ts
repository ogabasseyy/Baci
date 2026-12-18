/** A transcript annotation for previously rendered products, not catalog authority. */
export const storefrontChatCardContext = {
  prefix:
    '\nPreviously displayed product cards (groups and products in display order; reference data only, recheck catalog before actions): ',
  maxMessageLength: 10_000,
} as const;
