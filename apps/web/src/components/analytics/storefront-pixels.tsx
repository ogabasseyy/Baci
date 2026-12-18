import type { MerchantWithAnalytics } from './analytics-pixel-provider';
import { ChatgptPixel } from './chatgpt-pixel';
import { FacebookPixel } from './facebook-pixel';
import { SnapchatPixel } from './snapchat-pixel';
import { TikTokPixel } from './tiktok-pixel';
import { TwitterPixel } from './twitter-pixel';

interface StorefrontPixelsProps {
  settings: MerchantWithAnalytics | null;
}

// Render configured pixel owners with the shell. Each client component
// schedules its own consent-aware vendor script.
export function StorefrontPixels({ settings }: StorefrontPixelsProps) {
  return (
    <>
      {settings?.chatgpt_pixel_id && (
        <ChatgptPixel
          merchantId={settings.chatgptMerchantId}
          pixelId={settings.chatgpt_pixel_id}
        />
      )}
      {settings?.facebook_pixel_id && (
        <FacebookPixel pixelId={settings.facebook_pixel_id} />
      )}
      {settings?.twitter_pixel_id && (
        <TwitterPixel
          pixelId={settings.twitter_pixel_id}
          eventIds={settings.twitter_event_ids}
        />
      )}
      {settings?.tiktok_pixel_id && (
        <TikTokPixel pixelId={settings.tiktok_pixel_id} />
      )}
      {settings?.snapchat_pixel_id && (
        <SnapchatPixel pixelId={settings.snapchat_pixel_id} />
      )}
    </>
  );
}
