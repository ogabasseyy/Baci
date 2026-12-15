import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def load_module():
    module_path = Path(__file__).with_name('install-nginx-route.py')
    spec = importlib.util.spec_from_file_location('install_nginx_route', module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f'Unable to load {module_path}')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class InstallNginxProxyCacheTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_module()

    def test_writes_proxy_cache_conf_and_stale_resilience_directives(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            backup = root / 'backup'
            cache_conf = root / 'conf.d' / 'baci-cdn-proxy-cache.conf'
            cache_dir = root / 'cache' / 'baci_cdn_images'
            vhost = root / 'cdn.ogabassey.com'
            vhost.write_text(
                'server {\n'
                '    listen 443 ssl;\n'
                '    # Images - auto-serve WebP if supported\n'
                '}\n',
                encoding='utf-8',
            )

            with patch.object(self.module, 'validate_nginx_or_restore'):
                self.module.configure_paths(
                    [vhost],
                    backup,
                    cache_conf_path=cache_conf,
                    cache_dir_path=cache_dir,
                )

            self.assertTrue(cache_dir.is_dir())
            cache_conf_text = cache_conf.read_text(encoding='utf-8')
            self.assertIn('map $http_accept $baci_cdn_accept_norm', cache_conf_text)
            self.assertIn('keys_zone=baci_cdn_images:32m', cache_conf_text)

            vhost_text = vhost.read_text(encoding='utf-8')
            self.assertIn('proxy_cache baci_cdn_images;', vhost_text)
            self.assertIn(
                'proxy_cache_key "$scheme$proxy_host$request_uri|$baci_cdn_accept_norm";',
                vhost_text,
            )
            self.assertIn(
                'proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;',
                vhost_text,
            )
            self.assertIn('stale-while-revalidate=86400, stale-if-error=604800', vhost_text)
            self.assertIn('add_header CDN-Cache-Control', vhost_text)
            self.assertIn('add_header X-Content-Type-Options "nosniff" always;', vhost_text)
            self.assertIn('add_header X-Frame-Options "DENY" always;', vhost_text)
            self.assertIn(
                'add_header Referrer-Policy "strict-origin-when-cross-origin" always;',
                vhost_text,
            )
            self.assertEqual(
                vhost_text.count('limit_req zone=cdn_limit burst=150 nodelay;'),
                2,
            )
            # Default 15s transform timeout across 4 queued waves + 1 active wave + 5s buffer = 80s.
            self.assertIn('proxy_read_timeout 80s;', vhost_text)
            self.assertIn('proxy_cache_lock_age 80s;', vhost_text)
            self.assertIn('proxy_cache_lock_timeout 80s;', vhost_text)

    def test_scales_transformer_proxy_timeout_with_configured_transform_timeout(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            backup = root / 'backup'
            vhost = root / 'cdn.ogabassey.com'
            vhost.write_text(
                'server {\n'
                '    listen 443 ssl;\n'
                '    # Images - auto-serve WebP if supported\n'
                '}\n',
                encoding='utf-8',
            )

            with patch.dict(
                self.module.os.environ,
                {'CDN_TRANSFORMER_TIMEOUT_MS': '10000'},
            ):
                with patch.object(self.module, 'validate_nginx_or_restore'):
                    self.module.configure_paths([vhost], backup)

            vhost_text = vhost.read_text(encoding='utf-8')
            # (4 queued + 1 active) * 10s + 5s = 55s.
            self.assertIn('proxy_read_timeout 55s;', vhost_text)
            self.assertIn('proxy_cache_lock_age 55s;', vhost_text)
            self.assertIn('proxy_cache_lock_timeout 55s;', vhost_text)

    def test_upgrades_legacy_image_and_media_blocks_in_place(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            backup = root / 'backup'
            vhost = root / 'cdn.ogabassey.com'
            vhost.write_text(
                'server {\n'
                '    listen 443 ssl;\n'
                '    location ^~ /image/ {\n'
                '        limit_req zone=cdn_limit burst=50 nodelay;\n'
                '        if ($request_method = OPTIONS) {\n'
                '            return 204;\n'
                '        }\n'
                '        proxy_pass http://127.0.0.1:8095;\n'
                '        proxy_buffering on;\n'
                '    }\n'
                '    location ^~ /media/ {\n'
                '        limit_req zone=cdn_limit burst=100 nodelay;\n'
                '        proxy_pass https://aivqthbxdshhltbwipbr.supabase.co/storage/v1/object/public/media/;\n'
                '    }\n'
                '    # Images - auto-serve WebP if supported\n'
                '}\n',
                encoding='utf-8',
            )

            with patch.object(self.module, 'validate_nginx_or_restore'):
                self.module.configure_paths([vhost], backup)

            vhost_text = vhost.read_text(encoding='utf-8')
            self.assertEqual(vhost_text.count('location ^~ /image/'), 1)
            self.assertEqual(vhost_text.count('location ^~ /media/'), 1)
            self.assertEqual(
                vhost_text.count(
                    'proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;'
                ),
                2,
            )


if __name__ == '__main__':
    unittest.main()
