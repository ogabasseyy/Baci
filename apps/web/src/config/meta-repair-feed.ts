// Meta Commerce Manager catalog text limits. Reserve enough room for a device
// identifier when both the service and part grade have unusually long names.
export const metaRepairFeed = {
  titleMax: 150,
  descriptionMin: 30,
  descriptionMax: 5000,
  customLabelMax: 100,
  deviceTitleReserve: 8,
  gradeSeparator: ' – ',
  productType: 'Repair Services',
} as const;
