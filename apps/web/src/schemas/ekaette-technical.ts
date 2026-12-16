import { ekaettePhoneRankingSchema } from './ekaette-phone-ranking';

// A technical explanation never selects merchandise. Keep the validated
// explanation even if the model also emits irrelevant offer fields.
export const ekaetteTechnicalSchema = ekaettePhoneRankingSchema
  .pick({ preferred: true, explanation: true })
  .strip()
  .required({ explanation: true });
