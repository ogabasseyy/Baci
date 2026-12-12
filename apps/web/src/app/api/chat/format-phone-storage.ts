export function formatPhoneStorage(gigabytes: number) {
  return gigabytes >= 1024 && gigabytes % 1024 === 0
    ? `${gigabytes / 1024} TB`
    : `${gigabytes} GB`;
}
