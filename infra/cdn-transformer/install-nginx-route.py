from datetime import datetime, timezone
import ipaddress
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nginx_route_templates import (  # noqa: E402
    DEFAULT_PROXY_CACHE_DIR,
    DEFAULT_TRANSFORM_TIMEOUT_MS,
    build_media_storage_block as render_media_storage_block,
    build_proxy_cache_conf,
    build_transformer_block as render_transformer_block,
    upgrade_legacy_route_block,
)

paths = [
    Path('/etc/nginx/sites-enabled/cdn.ogabassey.com'),
    Path('/etc/nginx/sites-available/cdn.ogabassey.com'),
]
cache_conf_default_path = Path('/etc/nginx/conf.d/baci-cdn-proxy-cache.conf')
cache_dir_default_path = Path(DEFAULT_PROXY_CACHE_DIR)
backup_dir = Path('/etc/nginx/backup/cdn-transformer')
marker_text = '# Images - auto-serve WebP if supported'
nginx_test_timeout_seconds = 10
default_transformer_host = '127.0.0.1'
default_transformer_port = '8095'
default_media_storage_origin = (
    'https://aivqthbxdshhltbwipbr.supabase.co/storage/v1/object/public/media'
)
hostname_pattern = re.compile(
    r'^(?:localhost|[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
    r'(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)$'
)


def normalize_transformer_host(raw_host):
    host = raw_host.strip()
    if not host:
        raise SystemExit('CDN_TRANSFORMER_HOST must not be empty')
    if any(character in host for character in ';\r\n\t {}'):
        raise SystemExit(f'Invalid CDN_TRANSFORMER_HOST "{host}"')
    if host.startswith('[') and host.endswith(']'):
        host = host[1:-1]

    try:
        ip_address = ipaddress.ip_address(host)
    except ValueError:
        if hostname_pattern.fullmatch(host):
            return host
        raise SystemExit(f'Invalid CDN_TRANSFORMER_HOST "{host}"') from None

    if ip_address.version == 6:
        return f'[{ip_address.compressed}]'
    return ip_address.compressed


def get_transformer_upstream():
    host = normalize_transformer_host(
        os.environ.get('CDN_TRANSFORMER_HOST', default_transformer_host)
    )
    raw_port = os.environ.get('CDN_TRANSFORMER_PORT', default_transformer_port)
    if not re.fullmatch(r'[0-9]+', raw_port):
        raise SystemExit(
            f'Invalid CDN_TRANSFORMER_PORT "{raw_port}": expected an integer from 1 to 65535'
        )
    port = int(raw_port)
    if port < 1 or port > 65535:
        raise SystemExit(
            f'Invalid CDN_TRANSFORMER_PORT "{raw_port}": expected an integer from 1 to 65535'
        )
    return f'{host}:{port}'


def get_media_storage_origin():
    raw_origin = os.environ.get(
        'CDN_MEDIA_STORAGE_ORIGIN',
        default_media_storage_origin,
    ).strip()
    if any(character in raw_origin for character in ';\r\n\t {}'):
        raise SystemExit(f'Invalid CDN_MEDIA_STORAGE_ORIGIN "{raw_origin}"')

    parsed = urlparse(raw_origin.rstrip('/'))
    if (
        parsed.scheme != 'https'
        or not parsed.netloc
        or parsed.params
        or parsed.query
        or parsed.fragment
        or parsed.username
        or parsed.password
        or parsed.hostname is None
    ):
        raise SystemExit(f'Invalid CDN_MEDIA_STORAGE_ORIGIN "{raw_origin}"')

    media_path = '/storage/v1/object/public/media'
    if parsed.path != media_path and not parsed.path.startswith(f'{media_path}/'):
        raise SystemExit(f'Invalid CDN_MEDIA_STORAGE_ORIGIN "{raw_origin}"')

    host = normalize_transformer_host(parsed.hostname)
    sni_host = host[1:-1] if host.startswith('[') and host.endswith(']') else host
    try:
        raw_port = parsed.port
    except ValueError as error:
        raise SystemExit(f'Invalid CDN_MEDIA_STORAGE_ORIGIN "{raw_origin}"') from error

    port = f':{raw_port}' if raw_port else ''
    return {
        'host': f'{host}{port}',
        'sni_host': sni_host,
        'url': f'https://{host}{port}{parsed.path or ""}',
    }


def get_transform_timeout_ms():
    raw_timeout = os.environ.get('CDN_TRANSFORMER_TIMEOUT_MS', '').strip()
    if not raw_timeout:
        return DEFAULT_TRANSFORM_TIMEOUT_MS
    try:
        parsed = int(raw_timeout, 10)
    except ValueError:
        return DEFAULT_TRANSFORM_TIMEOUT_MS
    return max(1000, min(120_000, parsed))


def build_transformer_block(upstream=None):
    return render_transformer_block(
        upstream or get_transformer_upstream(),
        transform_timeout_ms=get_transform_timeout_ms(),
    )


def build_media_storage_block(origin=None):
    return render_media_storage_block(origin or get_media_storage_origin())


def read_config(path):
    try:
        return path.read_text(encoding='utf-8')
    except FileNotFoundError as error:
        raise SystemExit(f'{path}: config file not found') from error
    except PermissionError as error:
        raise SystemExit(f'{path}: permission denied reading config') from error


def resolve_write_path(path):
    return path.resolve() if path.is_symlink() else path


def find_marker_index(text):
    offset = 0
    for line in text.splitlines(keepends=True):
        if line.strip() == marker_text:
            return offset
        offset += len(line)
    return -1


def build_missing_route_blocks(text):
    blocks = []
    if not re.search(r'(?m)^\s*location\s+\^~\s+/image/', text):
        blocks.append(build_transformer_block())
    if not re.search(r'(?m)^\s*location\s+\^~\s+/media/', text):
        blocks.append(build_media_storage_block())
    return ''.join(blocks)


def atomic_write(path, text, file_stat=None):
    temp_path = path.with_name(f'.{path.name}.tmp-{os.getpid()}')
    try:
        with temp_path.open('w', encoding='utf-8') as file:
            file.write(text)
            file.flush()
            os.fsync(file.fileno())
        if file_stat is not None:
            os.chown(temp_path, file_stat.st_uid, file_stat.st_gid)
            os.chmod(temp_path, file_stat.st_mode)
        else:
            os.chmod(temp_path, 0o644)
        temp_path.replace(path)
    except Exception:
        temp_path.unlink(missing_ok=True)
        raise


def validate_nginx_or_restore(path, original_text, file_stat):
    try:
        result = subprocess.run(
            ['nginx', '-t'],
            capture_output=True,
            text=True,
            check=False,
            timeout=nginx_test_timeout_seconds,
        )
    except subprocess.TimeoutExpired as error:
        atomic_write(path, original_text, file_stat)
        raise SystemExit(
            f'{path}: nginx -t timed out after {error.timeout}s; '
            f'restored original config\nstdout:\n{error.stdout or ""}\n'
            f'stderr:\n{error.stderr or ""}'
        ) from error
    except OSError as error:
        atomic_write(path, original_text, file_stat)
        raise SystemExit(
            f'{path}: nginx -t could not run; restored original config\nerror:\n{error}'
        ) from error

    if result.returncode == 0:
        return

    atomic_write(path, original_text, file_stat)
    raise SystemExit(
        f'{path}: nginx -t failed after update; restored original config\n'
        f'stdout:\n{result.stdout}\nstderr:\n{result.stderr}'
    )


def ensure_proxy_cache_conf(cache_conf_path, cache_dir_path):
    cache_dir_path.mkdir(parents=True, exist_ok=True)
    cache_conf_path.parent.mkdir(parents=True, exist_ok=True)
    rendered = build_proxy_cache_conf(str(cache_dir_path))
    if cache_conf_path.exists() and read_config(cache_conf_path) == rendered:
        return
    original = read_config(cache_conf_path) if cache_conf_path.exists() else None
    stat = cache_conf_path.stat() if cache_conf_path.exists() else None
    atomic_write(cache_conf_path, rendered, stat)
    if original is not None:
        validate_nginx_or_restore(cache_conf_path, original, stat)


def configure_paths(
    config_paths=None,
    config_backup_dir=None,
    cache_conf_path=None,
    cache_dir_path=None,
):
    is_default_system_run = config_paths is None
    config_paths = paths if config_paths is None else config_paths
    config_backup_dir = backup_dir if config_backup_dir is None else config_backup_dir
    if cache_conf_path is not None or is_default_system_run:
        ensure_proxy_cache_conf(
            cache_conf_path or cache_conf_default_path,
            cache_dir_path or cache_dir_default_path,
        )

    processed_targets = set()
    stamp = datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
    config_backup_dir.mkdir(parents=True, exist_ok=True)

    for path in config_paths:
        target_path = resolve_write_path(path)
        if target_path in processed_targets:
            print(f'{path}: already handled via {target_path}')
            continue

        text = read_config(target_path)
        updated_text, img_upgraded = upgrade_legacy_route_block(
            text, '/image/', build_transformer_block()
        )
        updated_text, media_upgraded = upgrade_legacy_route_block(
            updated_text, '/media/', build_media_storage_block()
        )
        route_blocks = build_missing_route_blocks(updated_text)
        if not route_blocks and not img_upgraded and not media_upgraded:
            print(f'{path}: already configured target={target_path}')
            processed_targets.add(target_path)
            continue

        if route_blocks:
            marker_index = find_marker_index(updated_text)
            if marker_index == -1:
                raise SystemExit(f'{path}: marker not found: {marker_text}')
            updated_text = (
                f'{updated_text[:marker_index]}{route_blocks}{updated_text[marker_index:]}'
            )

        file_stat = target_path.stat()
        backup = config_backup_dir / f'{path.parent.name}-{path.name}.bak-{stamp}'
        backup.write_text(text, encoding='utf-8')
        atomic_write(target_path, updated_text, file_stat)
        validate_nginx_or_restore(target_path, text, file_stat)
        processed_targets.add(target_path)
        print(f'{path}: configured target={target_path}, backup={backup}')


def main():
    configure_paths()


if __name__ == '__main__':
    main()
