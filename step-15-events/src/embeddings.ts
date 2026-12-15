/**
 * Embeddings for semantic search.
 *
 * Production: Workers AI model @cf/baai/bge-m3 (1024 dimensions) via the AI binding.
 * Tests/CI: deterministic local embedder (same 1024 dimensions) selected by
 * EMBEDDING_MODE=test, so no network and no Cloudflare login.
 *
 * Both paths return a 1024-number vector. The question and the passages MUST be
 * embedded with the same model/mode, or similarity is meaningless.
 */
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMENSIONS = 1024;

export type EmbeddingMode = "workers-ai" | "test";

export function resolveEmbeddingMode(env: { EMBEDDING_MODE?: string }): EmbeddingMode {
  return env.EMBEDDING_MODE === "test" ? "test" : "workers-ai";
}

/** Deterministic 1024-dim unit-ish vector from text. Stable, no network. */
export function testEmbed(text: string): number[] {
  const out = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  // Token features (unigrams + bigrams) hashed into fixed dimensions.
  const tokens = normalized.match(/[a-z0-9%.-]+/g) ?? [];
  const add = (tok: string, weight: number) => {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = (h >>> 0) % EMBEDDING_DIMENSIONS;
    const sign = ((h >>> 1) & 1) === 0 ? 1 : -1;
    out[idx] += sign * weight;
  };
  for (const t of tokens) add(t, 1);
  for (let i = 0; i < tokens.length - 1; i++) add(tokens[i] + "_" + tokens[i + 1], 0.5);
  // L2 normalize so cosine distance behaves sensibly.
  let norm = 0;
  for (const v of out) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return out.map((v) => Number((v / norm).toFixed(8)));
}

export function assertEmbeddingDimensions(vector: unknown, label: string): number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
    const len = Array.isArray(vector) ? vector.length : typeof vector;
    throw new Error(`${label}: expected ${EMBEDDING_DIMENSIONS} embedding dimensions, got ${len}`);
  }
  for (let i = 0; i < vector.length; i++) {
    const n = vector[i];
    if (typeof n !== "number" || !Number.isFinite(n)) {
      throw new Error(`${label}: embedding[${i}] is not a finite number`);
    }
  }
  return vector as number[];
}

/** Parse a pgvector text value like "[0.1,0.2,...]" into a number array. */
export function parseVectorText(raw: string): number[] {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  if (!inner) return [];
  return inner.split(",").map((s) => Number(s.trim()));
}

export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

export interface AiLike {
  run(model: string, input: { text: string[] }): Promise<unknown>;
}

/** Embed one or more texts. Fails loudly on dimension mismatch. */
export async function embedTexts(
  env: { EMBEDDING_MODE?: string; AI?: AiLike },
  texts: string[],
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const mode = resolveEmbeddingMode(env);
  let vectors: number[][];
  if (mode === "test") {
    vectors = texts.map((t) => testEmbed(t));
  } else {
    const ai = env.AI;
    if (!ai || typeof ai.run !== "function") {
      throw new Error("Workers AI binding (AI) is missing. Set EMBEDDING_MODE=test for local tests.");
    }
    const result = (await ai.run(EMBEDDING_MODEL, { text: texts })) as { data?: unknown; shape?: unknown };
    const data = (result as { data?: unknown }).data;
    if (!Array.isArray(data)) {
      throw new Error(`Workers AI ${EMBEDDING_MODEL} returned no data array.`);
    }
    vectors = data as number[][];
  }
  return vectors.map((v, i) => assertEmbeddingDimensions(v, `embedding[${i}]`));
}

export async function embedText(env: { EMBEDDING_MODE?: string; AI?: AiLike }, text: string): Promise<number[]> {
  const [v] = await embedTexts(env, [text]);
  if (!v) throw new Error("Embedding returned no vector.");
  return v;
}