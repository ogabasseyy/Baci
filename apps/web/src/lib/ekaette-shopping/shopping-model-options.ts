import 'server-only';
import { OGABASSEY_MODEL_PROVIDER_OPTIONS } from '@/app/api/chat/ogabassey-model-providers';
export const shoppingModelOptions = () => ({
  ...OGABASSEY_MODEL_PROVIDER_OPTIONS,
  qwen: {
    reasoning: { effort: 'none' },
    providerOptions: { gateway: { zeroDataRetention: true } },
  },
  google: { thinkingConfig: { thinkingLevel: 'minimal' as const } },
});
