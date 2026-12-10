export function QuizPartialNotice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      className="rounded-xl border bg-muted p-4 text-sm text-foreground"
      role="status"
    >
      {message}
    </p>
  );
}
