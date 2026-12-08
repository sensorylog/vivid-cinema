/**
 * Bindings available to the Worker and its Durable Objects.
 * The public download API is anonymous; API_TOKEN is optional admin protection.
 */
export interface Env {
  TORRENT_SESSION: DurableObjectNamespace;
  STORAGE_QUOTA: DurableObjectNamespace;

  /** Transitional legacy binding. Removed only after all R2 code paths migrate. */
  BLOBS: R2Bucket;

  MAX_PEERS?: string;
  MAX_WAVE_BYTES?: string;
  R2_PART_SIZE?: string;
  API_TOKEN?: string;
}
