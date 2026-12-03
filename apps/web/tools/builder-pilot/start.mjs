import { registerHooks } from 'node:module';

// This executable is exclusively server-side. Select the official server marker
// without switching React itself to the RSC build used inside Next.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'server-only') return next(specifier, context);
    return next(specifier, {
      ...context,
      conditions: [...context.conditions, 'react-server'],
    });
  },
});
try {
  const { startPilot } = await import('./service.ts');
  const close = await startPilot();
  const stop = () => {
    close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  console.info('Private builder pilot listening');
} catch {
  console.error('Private builder pilot startup failed');
  process.exitCode = 1;
}
