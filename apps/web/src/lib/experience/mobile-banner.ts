import sharp, { type Sharp } from 'sharp';
// Match the asset service's full-colour PNG encoding before enforcing its byte limit.
export async function mobileBanner(photo: Sharp) {
  const png = await photo.clone().png().toBuffer();
  if (png.length <= 2097152) return png;
  // Even uncompressed RGBA pixels fit with room for the PNG container.
  return photo
    .clone()
    .resize({
      width: 680,
      height: 680,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
}

export async function bannerImage(bytes: string) {
  const photo = sharp(Buffer.from(bytes, 'base64'), {
    limitInputPixels: 24000000,
  });
  if (!['png', 'jpeg', 'webp'].includes((await photo.metadata()).format ?? ''))
    return null;
  return photo.rotate().resize({
    width: 1280,
    height: 1280,
    fit: 'inside',
    withoutEnlargement: true,
  });
}
