import { buildPlatformOnboardingMarkdown } from '@/lib/llms-markdown';
import { createPlatformMarkdownResponse } from '@/lib/platform-markdown-response';

export function GET(request: Request) {
  return createPlatformMarkdownResponse(
    request,
    '/onboarding',
    buildPlatformOnboardingMarkdown
  );
}
