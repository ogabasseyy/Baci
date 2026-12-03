/**
 * Live smoke test for configured Merchant Agent LLM providers.
 * Verifies streaming, tool calling, and providerOptions against real keys.
 * Run with: pnpm --filter @baci/web exec tsx src/scripts/smoke-merchant-agent-providers.ts
 */

import { stepCountIs, streamText, tool } from 'ai';
import { z } from 'zod';
import { getMerchantAgentProviderChain } from '@/ai/merchant-agent-provider-chain';

async function main() {
  const providers = getMerchantAgentProviderChain();
  if (providers.length === 0) {
    console.log('No OPENAI_API_KEY configured; skipping live smoke check.');
    return;
  }

  let anyPassed = false;
  for (const entry of providers) {
    process.stdout.write(`Testing ${entry.name} ... `);
    try {
      let pingCalls = 0;
      let lastEcho: string | null = null;

      const result = streamText({
        model: entry.model,
        providerOptions: entry.providerOptions,
        system: 'Call pingTool once with echo="ok", then reply concisely.',
        messages: [{ role: 'user', content: 'Run ping check' }],
        tools: {
          pingTool: tool({
            description: 'Return an ok echo for smoke verification',
            inputSchema: z.object({ echo: z.string() }),
            execute: async ({ echo }) => {
              pingCalls += 1;
              lastEcho = echo;
              return { pong: echo };
            },
          }),
        },
        stopWhen: stepCountIs(3),
        maxRetries: 0,
      });

      let text = '';
      for await (const delta of result.textStream) {
        text += delta;
      }
      if (pingCalls === 1 && lastEcho === 'ok') {
        console.log(`PASS (tool=1 echo="ok", text=${text.trim().slice(0, 60)})`);
        anyPassed = true;
      } else {
        console.log(
          `FAIL (expected 1 pingTool call with echo="ok", got calls=${pingCalls} echo=${String(lastEcho)})`
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.log(`FAIL (${msg.slice(0, 140)})`);
    }
  }

  if (!anyPassed) {
    process.exitCode = 1;
  }
}

void main();
