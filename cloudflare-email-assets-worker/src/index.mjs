const MIME_TYPES = {
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const url = new URL(request.url);
    const key = url.pathname.replace(/^\/+/, '');
    if (!key.startsWith('email-assets/')) {
      return new Response('Not Found', { status: 404 });
    }

    const extMatch = key.match(/\.[a-z0-9]+$/i);
    const contentType =
      (extMatch && MIME_TYPES[extMatch[0].toLowerCase()]) ||
      'application/octet-stream';

    const object = await env.EMAIL_ASSETS.get(key);
    if (!object) {
      return new Response('Not Found', { status: 404 });
    }

    return new Response(request.method === 'HEAD' ? null : object.body, {
      status: 200,
      headers: {
        'content-type': contentType,
        'cache-control': 'public, max-age=31536000, immutable',
        etag: object.httpEtag,
      },
    });
  },
};
