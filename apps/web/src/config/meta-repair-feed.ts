// Meta Commerce Manager catalog text limits. Reserve enough room for a device
// identifier when both the service and part grade have unusually long names.
export const metaRepairFeed = {
  titleMax: 150,
  descriptionMin: 30,
  descriptionMax: 5000,
  customLabelMax: 100,
  deviceTitleReserve: 48,
  gradeSeparator: ' – ',
  productType: 'Repair Services',
  // Keep the value already imported by the live Ogabassey Repairs data source.
  googleProductCategory: 'Service > Repair & Installation Service',
} as const;
