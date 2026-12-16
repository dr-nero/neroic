import OpenAI from 'openai';

export function getClient(env = process.env) {
  return env.OPENAI_API_KEY ? new OpenAI({ apiKey: env.OPENAI_API_KEY }) : null;
}

export const model = (env = process.env) => env.OPENAI_MODEL || 'gpt-4o-mini';
