// The preview policy only accepts local paths. Resolve only public builder
// files, never merchant-supplied hosts, storage buckets or signed URLs.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ merchant: string; file: string }> }
) {
  const { merchant, file } = await params;
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
  if (
    !uuid.test(merchant) ||
    !file.endsWith('.webp') ||
    !uuid.test(file.slice(0, -5))
  )
    return new Response(null, { status: 404 });
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!origin) return new Response(null, { status: 503 });
  return Response.redirect(
    new URL(
      `/storage/v1/object/public/merchant-assets/${merchant}/builder/${file}`,
      origin
    ),
    307
  );
}
