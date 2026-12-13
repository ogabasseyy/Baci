import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    {
      name: 'mock-cloudflare-workers',
      resolveId(id) {
        if (id === 'cloudflare:workers') return '\0cloudflare:workers';
      },
      load(id) {
        if (id === '\0cloudflare:workers') {
          return 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
        }
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
