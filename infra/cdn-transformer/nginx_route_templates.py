IMAGE_CACHE_CONTROL = (
    'public, max-age=31536000, immutable, '
    'stale-while-revalidate=86400, stale-if-error=604800'
)
PROXY_CACHE_ZONE_NAME = 'baci_cdn_images'
DEFAULT_PROXY_CACHE_DIR = '/var/cache/nginx/baci_cdn_images'
DEFAULT_TRANSFORM_TIMEOUT_MS = 15_000
MAX_PENDING_QUEUE_WAVES = 4
PROXY_TIMEOUT_BUFFER_SECONDS = 5


def compute_transformer_proxy_timeout_seconds(
    transform_timeout_ms=DEFAULT_TRANSFORM_TIMEOUT_MS,
    queue_waves=MAX_PENDING_QUEUE_WAVES,
    buffer_seconds=PROXY_TIMEOUT_BUFFER_SECONDS,
):
    """Budgets nginx read/lock timeouts across queued + active transform waves."""
    clamped_ms = max(1000, min(120_000, int(transform_timeout_ms)))
    per_wave_seconds = (clamped_ms + 999) // 1000
    return (queue_waves + 1) * per_wave_seconds + buffer_seconds


def build_proxy_cache_conf(cache_dir=DEFAULT_PROXY_CACHE_DIR):
    return f"""# Managed by infra/cdn-transformer/install-nginx-route.py.
# Normalizes Accept into 3 format buckets so format=auto variants never cross-poison
# or explode cache cardinality across user-agent strings.
map $http_accept $baci_cdn_accept_norm {{
    default "orig";
    "~*image/avif" "avif";
    "~*image/webp" "webp";
}}

proxy_cache_path {cache_dir} levels=1:2 keys_zone={PROXY_CACHE_ZONE_NAME}:32m max_size=2g inactive=30d use_temp_path=off;
"""


def build_transformer_block(
    upstream,
    transform_timeout_ms=DEFAULT_TRANSFORM_TIMEOUT_MS,
):
    proxy_timeout_s = compute_transformer_proxy_timeout_seconds(
        transform_timeout_ms
    )
    return f"""
    # Responsive image transformer for Next.js srcset variants.
    # Cloudflare reserves /cdn-cgi/image unless Image Transformations are enabled,
    # so app-generated responsive URLs use this origin-owned path instead.
    location ^~ /image/ {{
        limit_req zone=cdn_limit burst=150 nodelay;
        proxy_pass http://{upstream};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 5s;
        proxy_read_timeout {proxy_timeout_s}s;
        proxy_buffering on;
        proxy_buffer_size 16k;
        proxy_buffers 8 32k;
        proxy_cache {PROXY_CACHE_ZONE_NAME};
        proxy_cache_key "$scheme$proxy_host$request_uri|$baci_cdn_accept_norm";
        proxy_cache_valid 200 30d;
        proxy_cache_lock on;
        proxy_cache_lock_age {proxy_timeout_s}s;
        proxy_cache_lock_timeout {proxy_timeout_s}s;
        proxy_cache_background_update on;
        proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;
    }}

"""


def build_media_storage_block(origin):
    return f"""
    # Public media bucket origin for merchant-uploaded blog assets.
    # The app persists /media/<bucket path> CDN URLs; nginx maps them to Supabase.
    location ^~ /media/ {{
        limit_req zone=cdn_limit burst=150 nodelay;
        proxy_pass {origin['url']}/;
        proxy_http_version 1.1;
        proxy_ssl_server_name on;
        proxy_ssl_name {origin['sni_host']};
        proxy_set_header Host {origin['host']};
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_hide_header Access-Control-Allow-Origin;
        proxy_hide_header X-Content-Type-Options;
        proxy_hide_header X-Frame-Options;
        proxy_hide_header Referrer-Policy;
        proxy_hide_header Set-Cookie;
        proxy_connect_timeout 5s;
        proxy_read_timeout 20s;
        proxy_buffering on;
        proxy_buffer_size 16k;
        proxy_buffers 8 32k;
        proxy_cache {PROXY_CACHE_ZONE_NAME};
        proxy_cache_key "$scheme$proxy_host$request_uri";
        proxy_cache_valid 200 30d;
        proxy_cache_lock on;
        proxy_cache_lock_timeout 15s;
        proxy_cache_background_update on;
        proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;
        # Location-level add_header overrides server-level add_header inheritance in nginx;
        # explicitly preserve security headers alongside cache and CORS headers.
        add_header Cache-Control "{IMAGE_CACHE_CONTROL}" always;
        add_header CDN-Cache-Control "{IMAGE_CACHE_CONTROL}" always;
        add_header Access-Control-Allow-Origin "*" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    }}

"""


def find_matching_closing_brace(text, open_brace_index):
    depth = 0
    in_comment = False
    for index in range(open_brace_index, len(text)):
        char = text[index]
        if in_comment:
            if char == '\n':
                in_comment = False
            continue
        if char == '#':
            in_comment = True
        elif char == '{':
            depth += 1
        elif char == '}':
            depth -= 1
            if depth == 0:
                return index
    return -1


def upgrade_legacy_route_block(text, route_prefix, replacement_block):
    import re

    header_pattern = re.compile(
        rf'(?m)^[ \t]*location\s+\^~\s+{re.escape(route_prefix)}\s*\{{'
    )
    match = header_pattern.search(text)
    if not match:
        return text, False
    close_index = find_matching_closing_brace(text, match.end() - 1)
    if close_index == -1:
        return text, False
    end_index = close_index + 1
    if end_index < len(text) and text[end_index] == '\n':
        end_index += 1
    existing_block = text[match.start():end_index]
    cleaned = replacement_block.strip('\n') + '\n'
    if 'proxy_pass ' not in existing_block or existing_block.strip() == cleaned.strip():
        return text, False
    return f'{text[:match.start()]}{cleaned}{text[end_index:]}', True
