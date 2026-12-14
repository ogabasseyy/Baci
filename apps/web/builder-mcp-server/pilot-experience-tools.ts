import type { ExperienceToolName } from '../src/schemas/experience-tools';

export const pilotExperienceTools = [
  'get_experience_capabilities',
  'read_experience',
  'edit_experience',
  'begin_experience_upload',
  'write_experience_chunk',
  'finalize_experience_upload',
  'build_experience',
  'get_experience_operation',
  'read_experience_performance',
  'finalize_experience_build',
  'preview_experience',
  'read_experience_evidence',
] as const satisfies readonly ExperienceToolName[];
