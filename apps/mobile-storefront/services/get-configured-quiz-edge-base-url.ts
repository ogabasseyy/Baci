import Constants from 'expo-constants';
import { isSafeQuizEdgeBaseUrl } from './quiz-request';

function canonicalBaseUrl(raw: string): string | null {
  if (!raw || !isSafeQuizEdgeBaseUrl(raw)) return null;
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    return null;
  return url.href.replace(/\/+$/, '');
}

/** Returns the independently configured Worker base, optionally matching a supplied URL. */
export function getConfiguredQuizEdgeBaseUrl(
  expectedBaseUrl?: string
): string | null {
  const extra = Constants.expoConfig?.extra;
  const extraUrl =
    typeof extra?.quizEdgeUrl === 'string' ? extra.quizEdgeUrl.trim() : '';
  const raw = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL?.trim() || extraUrl;
  const configured = canonicalBaseUrl(raw);
  if (
    expectedBaseUrl !== undefined &&
    canonicalBaseUrl(expectedBaseUrl) !== configured
  ) {
    return null;
  }
  return configured;
}
