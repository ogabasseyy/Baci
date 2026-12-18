import Script from 'next/script';

export interface SocialPixelScriptProps {
  vendor: 'tiktok' | 'snapchat';
  pixelId: string;
  onReady: () => void;
}

function TikTokScript({
  pixelId,
  onReady,
}: Omit<SocialPixelScriptProps, 'vendor'>) {
  return (
    // biome-ignore lint/correctness/useInlineScriptId: A per-pixel id is present; the rule misreads the onReady attribute.
    <Script
      key={pixelId}
      strategy="afterInteractive"
      onReady={onReady}
      id={`tiktok-pixel-${pixelId}`}
    >
      {`
        !function (w, d, t) {
          w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._i[e]._u=i,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=document.createElement("script");o.type="text/javascript",o.async=!0,o.src=i+"?sdkid="+e+"&lib="+t;var a=document.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};
          ttq.load('${pixelId}');
          ttq.instance('${pixelId}').page();
        }(window, document, 'ttq');
      `}
    </Script>
  );
}

function SnapchatScript({
  pixelId,
  onReady,
}: Omit<SocialPixelScriptProps, 'vendor'>) {
  return (
    // biome-ignore lint/correctness/useInlineScriptId: A per-pixel id is present; the rule misreads the onReady attribute.
    <Script
      key={pixelId}
      strategy="afterInteractive"
      onReady={onReady}
      id={`snapchat-pixel-${pixelId}`}
    >
      {`
        (function(e,t,n){if(e.snaptr)return;var a=e.snaptr=function()
        {a.handleRequest?a.handleRequest.apply(a,arguments):a.queue.push(arguments)};
        a.queue=[];var s='script';r=t.createElement(s);r.async=!0;
        r.src=n;var u=t.getElementsByTagName(s)[0];
        u.parentNode.insertBefore(r,u);})(window,document,
        'https://sc-static.net/scevent.min.js');

        snaptr('init', '${pixelId}');
        snaptr('track', '${pixelId}', 'PAGE_VIEW');
      `}
    </Script>
  );
}

export default function SocialPixelScript({
  vendor,
  ...props
}: SocialPixelScriptProps) {
  return vendor === 'tiktok' ? (
    <TikTokScript {...props} />
  ) : (
    <SnapchatScript {...props} />
  );
}
