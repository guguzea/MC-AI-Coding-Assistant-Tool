/**
 * 本地语义嵌入（all-MiniLM-L6-v2，384 维，mean pooling + L2 归一化）
 *
 * - 懒加载单例：首次调用才动态 import @huggingface/transformers 并建 pipeline
 * - 模型权重缓存于 <dataRoot>/_models（构建脚本与运行时共用）
 * - ⚠️ pooling/normalize 必须在调用时传参；构造时选项会被忽略，
 *   返回 last_hidden_state [1, seq, 384]（已实测验证）
 */
import { join, resolve } from "path";

export const EMBEDDING_DIM = 384;
export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";

export interface Embedder {
  /** 批量嵌入；返回与输入等长的 Float32Array 数组，每个 [EMBEDDING_DIM] */
  embed(texts: string[]): Promise<Float32Array[]>;
}

const embedderByRoot = new Map<string, Promise<Embedder>>();

/**
 * 获取懒加载嵌入器（按 dataRoot 分键）。
 * 加载失败时允许下次重试（清空该根缓存并重抛）。
 */
export function getEmbedder(dataRoot: string): Promise<Embedder> {
  const key = resolve(dataRoot);
  const existing = embedderByRoot.get(key);
  if (existing) return existing;
  const created = (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      // 红线 2：运行时禁止静默联网——模型缺失时直接失败并降级 FTS5，而非从 Hub 静默下载
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      // The v4 pipeline discovers files before forwarding cache_dir; pass the actual local directory.
      const extractor = await pipeline("feature-extraction", join(key, "_models", EMBEDDING_MODEL), {
        device: "cpu",
        dtype: "q8", // existing onnx/model_quantized.onnx
        cache_dir: join(key, "_models"),
        local_files_only: true,
      });
      return {
        async embed(texts: string[]) {
          if (texts.length === 0) return [];
          const out = await extractor(texts, { pooling: "mean", normalize: true });
          const flat = out.data as Float32Array;
          const dims = out.dims as number[];
          const [n, d] = dims;
          if (dims.length !== 2 || n !== texts.length || d !== EMBEDDING_DIM ||
              !(flat instanceof Float32Array) || flat.length !== n * d) {
            throw new Error("Invalid embedding shape or data (expected float32 [batch, 384])");
          }
          const rows: Float32Array[] = [];
          for (let i = 0; i < n; i++) {
            rows.push(flat.subarray(i * d, (i + 1) * d));
          }
          return rows;
        },
      };
    })().catch((err: unknown) => {
      embedderByRoot.delete(key);
      throw err;
    });
  embedderByRoot.set(key, created);
  return created;
}

/** 归一化向量余弦相似度（向量已归一化时即点积）；空向量返回 0 */
export function cosine(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
