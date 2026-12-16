export function canvasOrigin() {
  return __DEV__ && process.env.EXPO_PUBLIC_LOCAL_BUILDER_CANVAS === 'true'
    ? 'http://127.0.0.1:43281'
    : 'https://usebaci.com';
}
