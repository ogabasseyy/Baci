type ImportedImageAsset = { src: string } | string;

export const getImportedImageSrc = (asset: ImportedImageAsset) =>
  typeof asset === 'string' ? asset : asset.src;
