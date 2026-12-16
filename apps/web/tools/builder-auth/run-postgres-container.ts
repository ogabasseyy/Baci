// The runner may exhaust the mirror's shared pull quota. Only retry a
// registry refusal, never a container failure or an ambiguous timeout.
export function runPostgresContainer(
  docker: (...args: string[]) => unknown,
  options: string[],
  image: string
): void {
  try {
    docker('run', ...options, image);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('status' in error) ||
      error.status !== 125 ||
      !('stderr' in error) ||
      typeof error.stderr !== 'string' ||
      !/toomanyrequests|429 Too Many Requests/i.test(error.stderr) ||
      !/^mirror\.gcr\.io\/library\/postgres:17-alpine@sha256:[a-f0-9]{64}$/.test(
        image
      )
    )
      throw error;
    docker('run', ...options, image.replace('mirror.gcr.io', 'docker.io'));
  }
}
