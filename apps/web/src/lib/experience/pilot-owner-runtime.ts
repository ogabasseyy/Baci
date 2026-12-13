import {
  type ExperienceOwnerRuntime,
  getExperienceOwnerRuntime,
} from './owner-runtime';

const pilotKey = Symbol.for('baci.experience.pilot-owner-runtime');
type PilotGlobal = typeof globalThis & {
  [pilotKey]?: ExperienceOwnerRuntime;
};

/** A dedicated Node pilot and separately bundled Next routes share this slot. */
export function installPilotExperienceOwnerRuntime(
  runtime: ExperienceOwnerRuntime
) {
  const processState = globalThis as PilotGlobal;
  if (getExperienceOwnerRuntime())
    throw Error('Experience runtime already installed');
  processState[pilotKey] = runtime;
  return () => {
    if (processState[pilotKey] === runtime) delete processState[pilotKey];
  };
}
