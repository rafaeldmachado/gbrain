import { describe, expect, test } from 'bun:test';
import { getRecipe } from '../src/core/ai/recipes/index.ts';
import { applyOpenAICompatConfig, defaultResolveAuth } from '../src/core/ai/gateway.ts';
import { assertTouchpoint } from '../src/core/ai/model-resolver.ts';
import { runCycle } from '../src/core/cycle.ts';

describe('kelp deployment compatibility', () => {
  test('existing model IDs retain the gateway endpoint, authentication and dimensions', () => {
    const recipe = getRecipe('vercel')!;
    expect(recipe).toBeDefined();
    expect(applyOpenAICompatConfig(recipe, { env: {} }).baseURL).toBe('https://ai-gateway.vercel.sh/v1');
    expect(defaultResolveAuth(recipe, { AI_GATEWAY_API_KEY: 'test-key' }, 'embedding').token).toBe('Bearer test-key');
    expect(() => defaultResolveAuth(recipe, {}, 'embedding')).toThrow();
    expect(recipe.touchpoints.embedding!.default_dims).toBe(1536);
    expect(recipe.touchpoints.embedding!.supports_multimodal).toBe(true);
    expect(() => assertTouchpoint(recipe, 'embedding', 'cohere/embed-v4.0')).not.toThrow();
    expect(() => assertTouchpoint(recipe, 'chat', 'openai/gpt-5.6-luna')).not.toThrow();
    expect(() => assertTouchpoint(recipe, 'expansion', 'google/gemma-4-31b-it')).not.toThrow();
  });

  test('autopilot explicit subsets cannot re-enable an operator-disabled phase', async () => {
    const original = process.env.GBRAIN_CYCLE_SKIP_PHASES;
    process.env.GBRAIN_CYCLE_SKIP_PHASES = ' propose_takes, grade_takes,calibration_profile ';
    try {
      const report = await runCycle(null, {
        brainDir: null,
        phases: ['lint', 'propose_takes', 'grade_takes', 'calibration_profile'],
        dryRun: true,
      });
      expect(report.phases.map(phase => phase.phase)).toEqual(['lint']);
    } finally {
      if (original === undefined) delete process.env.GBRAIN_CYCLE_SKIP_PHASES;
      else process.env.GBRAIN_CYCLE_SKIP_PHASES = original;
    }
  });
});
