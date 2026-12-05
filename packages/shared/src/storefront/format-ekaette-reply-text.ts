export function formatEkaetteReplyText(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"\])]+|—/g, (part) =>
    part === '—' ? '-' : part.replaceAll('—', '%E2%80%94')
  );
}
