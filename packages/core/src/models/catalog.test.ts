import { describe, expect, it } from 'vitest';
import { CLI_REGISTRY } from '../cli/registry.js';
import { runProfileForTargetAI } from '../promptBuilder/runRecommendation.js';
import { getModelPrice } from '../usage/pricing.js';
import {
  CLAUDE_MODELS,
  CLI_MODEL_EXAMPLES,
  CODEX_MODELS,
  CURSOR_MODELS,
  catalogModelForApiId,
  DEFAULT_GEMINI_API_MODEL,
  DEFAULT_OPENAI_API_MODEL,
  DEFAULT_WHISPER_MODEL,
  DIFFRAY_EXECUTOR_MODELS,
  GEMINI_API_MODELS,
  GEMINI_CLI_MODELS,
  GROK_MODELS,
  HELP_EMBEDDING_MODEL_OPTIONS,
  HELP_EMBEDDING_MODELS,
  helpEmbeddingModel,
  normalizeHelpEmbeddingModels,
  OPENAI_API_MODELS,
  resolveSpeechLanguage,
  SPEECH_LANGUAGES,
  STUDIO_GEN,
  STUDIO_OMNIVOICE,
  STUDIO_PIPER,
  STUDIO_TTS,
  speechModelTooSmallFor,
  WHISPER_MODEL_LARGE_TURBO,
  WHISPER_MODELS,
} from './catalog.js';

describe('resolveSpeechLanguage', () => {
  it('keeps a language the user picked', () => {
    expect(resolveSpeechLanguage('fa', 'en-US')).toBe('fa');
    expect(resolveSpeechLanguage('en', 'fa-IR')).toBe('en');
  });

  // The local runtime treats "no language" as English, so "auto" must never reach it.
  it('turns the old auto-detect into the system language', () => {
    expect(resolveSpeechLanguage('auto', 'fa-IR')).toBe('fa');
    expect(resolveSpeechLanguage('auto', 'de_DE')).toBe('de');
    expect(resolveSpeechLanguage('auto', 'en-GB')).toBe('en');
  });

  it('falls back to English for a system language or value it does not know', () => {
    expect(resolveSpeechLanguage('auto', 'ja-JP')).toBe('en');
    expect(resolveSpeechLanguage('klingon', '')).toBe('en');
    expect(resolveSpeechLanguage(undefined)).toBe('en');
    expect(resolveSpeechLanguage('')).toBe('en');
  });
});

describe('speechModelTooSmallFor', () => {
  it('flags the small models for Persian and clears the large one', () => {
    expect(speechModelTooSmallFor('tiny', 'fa')).toBe(true);
    expect(speechModelTooSmallFor('base', 'fa')).toBe(true);
    expect(speechModelTooSmallFor('small', 'fa')).toBe(true);
    expect(speechModelTooSmallFor(WHISPER_MODEL_LARGE_TURBO, 'fa')).toBe(false);
  });

  it('never flags English', () => {
    for (const model of WHISPER_MODELS) {
      expect(speechModelTooSmallFor(model.key, 'en')).toBe(false);
    }
  });
});

// These guard the catalog against a half-done update: a renamed model that loses its price, a
// default that is no longer in its own list, or an example for a CLI that no longer exists.
describe('model catalog', () => {
  it('prices every Claude, Codex, and Gemini CLI model', () => {
    const models = [CLAUDE_MODELS, CODEX_MODELS, GEMINI_CLI_MODELS].flatMap((m) =>
      Object.values(m),
    );
    for (const model of models) {
      expect(getModelPrice(model.apiId), model.apiId).not.toBeNull();
    }
  });

  it('prices every Grok model and keeps each CLI argument unique', () => {
    for (const model of Object.values(GROK_MODELS)) {
      expect(getModelPrice(model.apiId), model.apiId).not.toBeNull();
    }
    for (const models of [GROK_MODELS, CURSOR_MODELS]) {
      const args = Object.values(models).map((m) => m.cliArg);
      expect(new Set(args).size).toBe(args.length);
    }
  });

  // Pricing matches by prefix, so a -lite id that loses its own entry is billed as its parent.
  it('prices a Gemini flash-lite model at its own rate, not the Flash rate it starts with', () => {
    expect(getModelPrice('gemini-2.5-flash')?.input).toBe(0.3);
    expect(getModelPrice('gemini-2.5-flash-lite')?.input).toBe(0.1);
    expect(getModelPrice('gemini-3.1-flash-lite')?.input).toBe(0.25);
  });

  it('prices the Gemini 4 and GPT-6.x models at their own rates', () => {
    expect(getModelPrice('gemini-4-carbon')).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2,
    });
    expect(getModelPrice('gemini-4-hydrogen')?.input).toBe(1.5);
    expect(getModelPrice('gpt-6.3-astra')).toEqual({
      input: 8,
      output: 40,
      cacheRead: 0.4,
      cacheWrite: 10,
    });
    expect(getModelPrice('gpt-6.2-sol')?.input).toBe(2);
    expect(getModelPrice('gpt-6.1-terra')?.input).toBe(1);
    // The models these replace still price the logs that name them.
    expect(getModelPrice('gpt-6.2-astra')?.input).toBe(8);
    expect(getModelPrice('gpt-6-astra')?.input).toBe(10);
    expect(getModelPrice('gpt-6.1-sol')?.input).toBe(2);
  });

  it('prices GPT-5.6 Sol at its list rate, now that the promotion is over', () => {
    expect(getModelPrice('gpt-5.6-sol')).toEqual({
      input: 5,
      output: 30,
      cacheRead: 0.5,
      cacheWrite: 6.25,
    });
  });

  it('offers every Codex and Gemini CLI model to Ask AI, so none is a CLI-only id', () => {
    const openai = OPENAI_API_MODELS.map((m) => m.value);
    for (const model of Object.values(CODEX_MODELS)) expect(openai).toContain(model.apiId);
    const gemini = GEMINI_API_MODELS.map((m) => m.value);
    for (const model of Object.values(GEMINI_CLI_MODELS)) expect(gemini).toContain(model.apiId);
  });

  // Same prefix pitfall: 'claude-fable-5' is a prefix of 'claude-fable-5-2', so without its own
  // entry the newer, cheaper model would be billed at the older rate.
  it('prices Fable 5.2 at its own rate, not the Fable 5 or 5.1 rate it starts with', () => {
    expect(getModelPrice('claude-fable-5')?.input).toBe(10);
    expect(getModelPrice('claude-fable-5-1')?.input).toBe(10);
    expect(getModelPrice('claude-fable-5-2')).toEqual({
      input: 8,
      output: 40,
      cacheRead: 0.2,
      cacheWrite: 10,
    });
    expect(getModelPrice('claude-fable-5-2-20261101')?.input).toBe(8);
    expect(getModelPrice('claude-mythos-5-2')?.input).toBe(8);
  });

  // Claude Code's `opus` and `sonnet` aliases mean these, so the run profiles must name them.
  it('names the models Claude Code starts for its aliases', () => {
    expect(Object.values(CLAUDE_MODELS).map((m) => m.apiId)).toEqual([
      'claude-haiku-5-5',
      'claude-sonnet-5-6',
      'claude-opus-5-6',
      'claude-fable-5-2',
    ]);
  });

  // 'claude-opus-5' is a prefix of 'claude-opus-5-6', so without its own entry it costs $5/$25.
  it('prices Opus 5.6 and Sonnet 5.6 at their own rates, not the 5.0 rates they start with', () => {
    expect(getModelPrice('claude-opus-5-6')).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
    expect(getModelPrice('claude-sonnet-5-6')).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
    });
    expect(getModelPrice('claude-opus-5-6-20261201')?.input).toBe(4);
    // The models these replace still price the logs that name them.
    expect(getModelPrice('claude-opus-5-5')?.input).toBe(4);
    expect(getModelPrice('claude-sonnet-5-5')?.cacheRead).toBe(0.1);
    expect(getModelPrice('claude-opus-5')?.input).toBe(5);
    expect(getModelPrice('claude-sonnet-5')?.cacheRead).toBe(0.2);
  });

  it('offers Diffray the same Cursor models as the launch menu', () => {
    expect(DIFFRAY_EXECUTOR_MODELS['cursor-agent-cli']).toEqual(
      Object.values(CURSOR_MODELS).map((m) => ({ value: m.cliArg, label: m.label })),
    );
  });

  it('keeps each default inside its own list', () => {
    expect(OPENAI_API_MODELS.map((m) => m.value)).toContain(DEFAULT_OPENAI_API_MODEL);
    expect(GEMINI_API_MODELS.map((m) => m.value)).toContain(DEFAULT_GEMINI_API_MODEL);
    expect(WHISPER_MODELS.map((m) => m.key)).toContain(DEFAULT_WHISPER_MODEL);
  });

  it('keeps the large Whisper model quantized, so it is not a multi-GB download', () => {
    const large = WHISPER_MODELS.find((m) => m.key === WHISPER_MODEL_LARGE_TURBO);
    expect(large?.hubId).toBe('onnx-community/whisper-large-v3-turbo');
    expect(large?.dtype).toBeTruthy();
    // Every language that asks for a bigger model asks for one that exists.
    for (const lang of SPEECH_LANGUAGES) {
      if (lang.recommendedModel) {
        expect(WHISPER_MODELS.map((m) => m.key)).toContain(lang.recommendedModel);
      }
    }
  });

  it('names an embedding model with a positive vector size for every API provider', () => {
    expect(Object.keys(HELP_EMBEDDING_MODELS).sort()).toEqual(['gemini', 'ollama', 'openai']);
    for (const model of Object.values(HELP_EMBEDDING_MODELS)) {
      expect(model.id).not.toBe('');
      expect(model.dimensions).toBeGreaterThan(0);
    }
  });

  it('only has examples for CLIs in the registry', () => {
    const ids = new Set(CLI_REGISTRY.map((cli) => cli.id));
    for (const cliId of Object.keys(CLI_MODEL_EXAMPLES)) expect(ids.has(cliId), cliId).toBe(true);
  });

  it('is what the run profiles show', () => {
    const labels = runProfileForTargetAI('claude-code').models.map((m) => m.label);
    expect(labels).toEqual(Object.values(CLAUDE_MODELS).map((m) => m.label));
  });

  it('finds a model by API id, ignoring dates and the 1M tag', () => {
    expect(catalogModelForApiId(`${CLAUDE_MODELS.opus.apiId}-20260101`)).toBe(CLAUDE_MODELS.opus);
    expect(catalogModelForApiId(`${CLAUDE_MODELS.opus.apiId}[1m]`)).toBe(CLAUDE_MODELS.opus);
    expect(catalogModelForApiId('some-other-model')).toBeUndefined();
  });
});

describe('help embedding model options', () => {
  it('offers the default first for every provider', () => {
    for (const provider of Object.keys(HELP_EMBEDDING_MODELS) as Array<
      keyof typeof HELP_EMBEDDING_MODELS
    >) {
      const values = HELP_EMBEDDING_MODEL_OPTIONS[provider].map((o) => o.value);
      // The picker shows the first entry as the recommended one, so it has to be what is used when
      // nothing is picked.
      expect(values[0], provider).toBe(HELP_EMBEDDING_MODELS[provider].id);
      expect(new Set(values).size, provider).toBe(values.length);
    }
  });

  it('covers exactly the providers that have a default', () => {
    expect(Object.keys(HELP_EMBEDDING_MODEL_OPTIONS).sort()).toEqual(
      Object.keys(HELP_EMBEDDING_MODELS).sort(),
    );
  });
});

describe('helpEmbeddingModel', () => {
  it('returns the model picked for that provider, trimmed', () => {
    expect(helpEmbeddingModel('openai', { openai: '  text-embedding-3-large ' })).toBe(
      'text-embedding-3-large',
    );
  });

  it('only looks at its own provider', () => {
    expect(helpEmbeddingModel('gemini', { openai: 'text-embedding-3-large' })).toBe(
      HELP_EMBEDDING_MODELS.gemini.id,
    );
  });

  it('falls back to the default when nothing usable is picked', () => {
    expect(helpEmbeddingModel('ollama', {})).toBe(HELP_EMBEDDING_MODELS.ollama.id);
    expect(helpEmbeddingModel('ollama', { ollama: '' })).toBe(HELP_EMBEDDING_MODELS.ollama.id);
    expect(helpEmbeddingModel('ollama', { ollama: '   ' })).toBe(HELP_EMBEDDING_MODELS.ollama.id);
    expect(helpEmbeddingModel('ollama', null)).toBe(HELP_EMBEDDING_MODELS.ollama.id);
    expect(helpEmbeddingModel('ollama', undefined)).toBe(HELP_EMBEDDING_MODELS.ollama.id);
  });
});

describe('normalizeHelpEmbeddingModels', () => {
  it('keeps a good pick for each known provider', () => {
    expect(normalizeHelpEmbeddingModels({ openai: 'a', gemini: 'b', ollama: 'bge-m3' })).toEqual({
      openai: 'a',
      gemini: 'b',
      ollama: 'bge-m3',
    });
  });

  it('drops providers it does not know', () => {
    expect(normalizeHelpEmbeddingModels({ anthropic: 'x', ollama: 'bge-m3' })).toEqual({
      ollama: 'bge-m3',
    });
  });

  it('drops values that are not non-empty strings', () => {
    expect(normalizeHelpEmbeddingModels({ openai: 5, gemini: '   ', ollama: ['bge-m3'] })).toEqual(
      {},
    );
    expect(normalizeHelpEmbeddingModels({ openai: null, gemini: { id: 'x' } })).toEqual({});
  });

  it('trims names and caps them at 200 characters', () => {
    const out = normalizeHelpEmbeddingModels({ openai: '  spaced  ', ollama: 'm'.repeat(500) });
    expect(out.openai).toBe('spaced');
    expect(out.ollama).toHaveLength(200);
  });

  it('turns anything that is not a plain object into an empty map', () => {
    for (const junk of [null, undefined, 'openai', 7, true, ['openai']]) {
      expect(normalizeHelpEmbeddingModels(junk), String(junk)).toEqual({});
    }
  });
});

describe('Studio narration engines', () => {
  it('names a model for every engine that needs one, and voices for every engine but ElevenLabs', () => {
    expect(STUDIO_TTS.openai.model).toBe('gpt-4o-mini-tts');
    expect(STUDIO_TTS.gemini.model).toBeTruthy();
    expect(STUDIO_TTS.elevenlabs.model).toBe('eleven_v3');
    for (const [id, engine] of Object.entries(STUDIO_TTS)) {
      if (id !== 'elevenlabs') expect(engine.voices.length, id).toBeGreaterThan(0);
      expect(new Set(engine.voices.map((v) => v.id)).size, id).toBe(engine.voices.length);
    }
  });

  it('lists Persian voices for the engine with one voice per locale, and never a Chinese one', () => {
    expect(STUDIO_TTS.azure.voices.filter((v) => v.locale === 'fa-IR')).toHaveLength(2);
    for (const engine of Object.values(STUDIO_TTS)) {
      for (const voice of engine.voices) {
        expect(voice.locale ?? '', voice.id).not.toMatch(/^(zh|cmn|yue)\b/);
        expect(voice.label).not.toMatch(/\p{Script=Han}/u);
      }
    }
  });
});

describe('Studio local voices', () => {
  const pinned = (
    files: readonly { url: string; sha256: string; size: number; path: string }[],
  ) => {
    for (const file of files) {
      expect(file.sha256, file.path).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size, file.path).toBeGreaterThan(0);
      // A fixed revision, never a branch, so the hash keeps matching what is downloaded.
      expect(file.url, file.path).toMatch(
        /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/[0-9a-f]{40}\//,
      );
      expect(decodeURI(file.url).endsWith(file.path), file.path).toBe(true);
    }
  };

  it('pins every Piper voice file and flags every voice not free for commercial use', () => {
    const voices = STUDIO_PIPER.voices;
    expect(voices.length).toBeGreaterThan(100);
    expect(new Set(voices.map((v) => v.id)).size).toBe(voices.length);
    for (const voice of voices) {
      pinned(voice.files);
      expect(voice.id, voice.id).toMatch(/^[\p{L}\p{N}_.-]{1,100}$/u);
      expect(voice.files.map((f) => f.path)).toEqual([`${voice.id}.onnx`, `${voice.id}.onnx.json`]);
      // A license not named plainly is treated as non-commercial until someone reads it.
      expect(voice.nonCommercial, voice.id).toBe(
        /NC/.test(voice.license) || voice.license === 'Unknown',
      );
      expect(voice.locale, voice.id).not.toMatch(/^(zh|cmn|yue)\b/);
      expect(['x_low', 'low', 'medium', 'high']).toContain(voice.quality);
      if (voice.speakers) {
        expect(voice.speakers.length, voice.id).toBeGreaterThan(1);
        expect(voice.speakers.length, voice.id).toBeLessThan(10_000);
      }
    }
  });

  it('keeps the pack Dev Setup installs: three free Persian voices and HFC Female', () => {
    const pack = STUDIO_PIPER.voices.filter((v) => v.pack);
    expect(pack.map((v) => [v.id, v.label, v.license])).toEqual([
      ['en_US-hfc_female-medium', 'HFC Female', 'CC BY-NC-SA 4.0'],
      ['fa_IR-amir-medium', 'Amir', 'CC0'],
      ['fa_IR-ganji-medium', 'Ganji', 'CC0'],
      ['fa_IR-reza_ibrahim-medium', 'Reza Ibrahim', 'CC0'],
    ]);
    // Moving to a newer revision must not change what the pack downloads.
    expect(pack.find((v) => v.id === 'fa_IR-amir-medium')?.files[0]?.sha256).toBe(
      'fb815380d969ea372b0b21b0de14421f58fe481047e153e69685d079b6e1a9d1',
    );
  });

  it('offers every quality of a voice and every speaker of a model with several', () => {
    const ids = STUDIO_PIPER.voices.map((v) => v.id);
    expect(ids).toEqual(expect.arrayContaining(['en_US-amy-low', 'en_US-amy-medium']));
    const vctk = STUDIO_PIPER.voices.find((v) => v.id === 'en_GB-vctk-medium');
    expect(vctk?.speakers?.length).toBe(109);
  });

  it('pins every OmniVoice file and says its weights are non-commercial', () => {
    pinned(STUDIO_OMNIVOICE.files);
    expect(STUDIO_OMNIVOICE.weightsLicense).toBe('CC BY-NC 4.0');
    expect(STUDIO_OMNIVOICE.files.map((f) => f.path)).toContain('model.safetensors');
  });
});

describe('Studio generated media', () => {
  it('names one model per kind and provider, priced, and no Sora or Veo preview', () => {
    expect(STUDIO_GEN.image.openai.model).toBe('gpt-image-2.5-flare');
    expect(STUDIO_GEN.image.gemini.model).toBe('gemini-nano-banana-2.1');
    expect(STUDIO_GEN.video.gemini.model).toBe('gemini-omni-1.1-flash');
    expect(JSON.stringify(STUDIO_GEN)).not.toMatch(/sora|veo-3\.1-.*preview/i);
    for (const price of Object.values(STUDIO_GEN.image.openai.estimatePerImage)) {
      expect(price).toBeGreaterThan(0);
    }
    expect(
      STUDIO_GEN.video.gemini.pricePerSecond * STUDIO_GEN.video.gemini.expectedSeconds,
    ).toBeCloseTo(0.8);
  });
});
