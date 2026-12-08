/**
 * Bindings available to the Worker and its Durable Objects.
 * The public download API is anonymous; API_TOKEN is optional admin protection.
 */
export interface Env {
  TORRENT_SESSION: DurableObjectNamespace;
  STORAGE_QUOTA: DurableObjectNamespace;

  MAX_PEERS?: string;
  MAX_WAVE_BYTES?: string;
  API_TOKEN?: string;
}
