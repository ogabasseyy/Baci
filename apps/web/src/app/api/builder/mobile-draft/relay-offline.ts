export const offline = () =>
  Response.json(
    { error: 'Private preview is offline.' },
    { status: 503, headers: { 'Cache-Control': 'private, no-store' } }
  );
