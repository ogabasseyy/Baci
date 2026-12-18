export function RequestBody({ body }: { body: object }) {
  return (
    <details className="rounded-lg border bg-muted/40 text-sm">
      <summary className="cursor-pointer px-4 py-3 font-medium text-foreground">
        Example request body
      </summary>
      <pre className="overflow-x-auto border-t p-4 text-xs leading-6 text-foreground">
        <code>{JSON.stringify(body, null, 2)}</code>
      </pre>
    </details>
  );
}
