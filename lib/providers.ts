// Client-safe LLM provider presets. Each provider is OpenAI-compatible
// (base URL + API key + model id); the user picks one and brings their own key.
export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  keyHint: string;
  note?: string;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'tokenrouter',
    name: 'TokenRouter',
    baseUrl: 'https://api.tokenrouter.com/v1',
    defaultModel: 'deepseek/deepseek-v4.1-flash-1214-free',
    keyHint: 'TokenRouter API key (tokenrouter.com/console/token)',
    note: 'Default. Free DeepSeek model available; copy model ids from tokenrouter.com/models.',
  },
  {
    id: 'freemodel',
    name: 'FreeModel (freemodel.in)',
    baseUrl: 'https://freemodel.in/v1',
    defaultModel: 'deepseek-v4.1-flash-1017',
    keyHint: 'fm_live_… (freemodel.in — free account + API key)',
    note: 'OpenAI-compatible gateway: 1M free tokens/month on the free models (DeepSeek V4.1 Flash, GLM-5.3 Flash, Claude Haiku, GPT/Grok tiers). Keys start with fm_live_.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    keyHint: 'sk-or-… (openrouter.ai/keys)',
    note: 'Hundreds of models, many with free tiers (model ids end with :free).',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek (official)',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    keyHint: 'sk-… (platform.deepseek.com)',
    note: 'DeepSeek official OpenAI-compatible API.',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'deepseek-r1-distill-llama-70b',
    keyHint: 'gsk_… (console.groq.com/keys)',
    note: 'Very fast inference with a generous free tier.',
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModel: '',
    keyHint: 'csk-… (cloud.cerebras.ai)',
    note: 'Free tier; copy the exact model id from the Cerebras dashboard.',
  },
  {
    id: 'gemini',
    name: 'Google Gemini (OpenAI-compatible)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    keyHint: 'Google AI Studio API key',
    note: 'Gemini offers a free tier via AI Studio.',
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    keyHint: 'Mistral API key (console.mistral.ai)',
    note: 'Free “Experiment” tier available.',
  },
  {
    id: 'together',
    name: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModel: '',
    keyHint: 'Together API key (api.together.ai)',
    note: 'Copy the exact model id from the Together model list.',
  },
  {
    id: 'fireworks',
    name: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModel: '',
    keyHint: 'Fireworks API key',
    note: 'Model ids look like accounts/fireworks/models/….',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: '',
    keyHint: 'xAI API key (console.x.ai)',
    note: 'Copy the Grok model id from the xAI console.',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude (OpenAI-compat)',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: '',
    keyHint: 'sk-ant-… (console.anthropic.com)',
    note: 'Anthropic exposes an OpenAI-compatible chat/completions endpoint; copy a Claude model id.',
  },
  {
    id: 'ollama',
    name: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'deepseek-r1:7b',
    keyHint: 'not required for local Ollama — type "ollama"',
    note: 'Runs on your own machine / server; no API costs.',
  },
  {
    id: 'sambanova',
    name: 'SambaNova Cloud',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    keyHint: 'SambaNova API key (cloud.sambanova.ai)',
    note: 'Fast inference with a free developer tier; OpenAI-compatible.',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: '',
    keyHint: 'nvapi-… (build.nvidia.com)',
    note: 'NVIDIA hosted models (build.nvidia.com) — free credits; copy the model id from the model card.',
  },
  {
    id: 'github-models',
    name: 'GitHub Models',
    baseUrl: 'https://models.inference.ai.azure.com',
    defaultModel: 'gpt-4o-mini',
    keyHint: 'GitHub PAT with models:read (github.com/settings/tokens)',
    note: 'Free rate-limited access to OpenAI/Llama/Mistral etc. with a GitHub personal access token.',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face Router',
    baseUrl: 'https://router.huggingface.co/v1',
    defaultModel: '',
    keyHint: 'hf_… (huggingface.co/settings/tokens)',
    note: 'OpenAI-compatible router to hundreds of community models; copy the model id from the model page.',
  },
  {
    id: 'deepinfra',
    name: 'DeepInfra',
    baseUrl: 'https://api.deepinfra.com/v1/openai',
    defaultModel: 'meta-llama/Meta-Llama-3.1-8B-Instruct',
    keyHint: 'DeepInfra API key (deepinfra.com/dash)',
    note: 'OpenAI-compatible open-model hosting with free trial credits.',
  },
  {
    id: 'novita',
    name: 'Novita AI',
    baseUrl: 'https://api.novita.ai/v3/openai',
    defaultModel: '',
    keyHint: 'Novita API key (novita.ai/settings/key-management)',
    note: 'OpenAI-compatible open-model gateway with free credits.',
  },
  {
    id: 'chutes',
    name: 'Chutes',
    baseUrl: 'https://llm.chutes.ai/v1',
    defaultModel: '',
    keyHint: 'cpk_… (chutes.ai)',
    note: 'Serverless open-model inference (DeepSeek, Llama, Qwen) with a free tier.',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (local)',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: '',
    keyHint: 'not required — type "lmstudio"',
    note: 'Runs on your own machine / server through LM Studio’s OpenAI-compatible server.',
  },
  {
    id: 'custom',
    name: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    defaultModel: '',
    keyHint: 'your provider API key',
    note: 'Any endpoint that implements /chat/completions (or /responses).',
  },
];

export function findProviderByBaseUrl(baseUrl: string): ProviderPreset | undefined {
  const norm = (baseUrl || '').replace(/\/+$/, '').toLowerCase();
  return PROVIDERS.find((p) => p.baseUrl && p.baseUrl.replace(/\/+$/, '').toLowerCase() === norm);
}
