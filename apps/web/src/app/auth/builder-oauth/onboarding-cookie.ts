export const onboardingCookie = {
  name: '__Host-baci-builder-pilot-intent',
  options: {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
  },
} as const;
