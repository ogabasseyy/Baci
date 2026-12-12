'use client';

import { Download, Loader2 } from 'lucide-react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';

const documentPath =
  /^\/api\/storefront\/account\/orders\/[^/]+\/(receipt|invoice)$/;

// The account endpoints send UTF-8 and ASCII names in this order of preference.
function getFilename(disposition: string): string {
  const utf8Name = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const asciiName = /filename="([^"]+)"/i.exec(disposition)?.[1];
  if (utf8Name) {
    try {
      return decodeURIComponent(utf8Name);
    } catch {
      // Use the server's ASCII filename if UTF-8 decoding fails.
    }
  }
  return asciiName || 'document.pdf';
}

function saveDocument(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Let the browser finish handing the blob to its download manager.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export function AccountDocumentDownload({
  children,
  className,
  href,
}: {
  children: ReactNode;
  className?: string;
  href: string;
}) {
  const [state, setState] = useState<'idle' | 'downloading' | 'error'>('idle');

  async function handleDownload(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.currentTarget.origin !== window.location.origin ||
      !documentPath.test(event.currentTarget.pathname)
    ) {
      return;
    }

    event.preventDefault();
    if (state === 'downloading') return;

    setState('downloading');
    try {
      const response = await fetch(href, {
        credentials: 'same-origin',
        redirect: 'error',
      });
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';')[0] !==
          'application/pdf'
      ) {
        setState('error');
        return;
      }

      const blob = await response.blob();
      if (!blob.size) {
        setState('error');
        return;
      }

      saveDocument(
        blob,
        getFilename(response.headers.get('content-disposition') ?? '')
      );
      setState('idle');
    } catch {
      setState('error');
    }
  }

  return (
    <div>
      <Button asChild className={className}>
        <a
          href={href}
          aria-busy={state === 'downloading'}
          aria-disabled={state === 'downloading'}
          onClick={handleDownload}
        >
          {state === 'downloading' ? (
            <Loader2
              aria-hidden="true"
              className="mr-2 size-4 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Download aria-hidden="true" className="mr-2 size-4" />
          )}
          {children}
        </a>
      </Button>
      {state === 'error' && (
        <p role="alert" className="mt-2 max-w-60 text-sm text-muted-foreground">
          Could not download this document. Try again.
        </p>
      )}
    </div>
  );
}
