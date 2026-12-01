declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    SOLANA_RPC_URL?: string;
    LABELVAULT_MINT?: string;
  }
}
