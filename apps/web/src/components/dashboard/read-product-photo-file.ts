const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function readProductPhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(
      new Error('Please choose an image file (PNG, JPG, or WebP).')
    );
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return Promise.reject(new Error('Image must be 5 MB or smaller.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read image file'));
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });
}
