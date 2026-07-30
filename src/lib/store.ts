// セッション・コメント・スナップショットの保存
// 本番（Vercel）: Upstash Redis を使用
// 開発（ローカル）: Redis 環境変数がなければメモリに保存
//
// キー構成（同時書き込みでコメントが消えないよう、追記できるデータ型を使う）:
//   session:{id}                    メタ情報（URL・タイトル・作成/削除日時）
//   session:{id}:comments           コメントのリスト（RPUSH で追記のみ）
//   session:{id}:snapshots          スナップショット一覧（ハッシュ: snapshotId -> JSON）
//   session:{id}:snapimg:{snapId}   スナップショット画像（data URL 文字列）

export const SESSION_TTL_DAYS = 7;
const TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export type Comment = {
  id: string;
  snapshotId: string; // どのスナップショットに打たれたピンか
  x: number; // スナップショット画像に対する 0-100 のパーセント
  y: number;
  text: string;
  author: string;
  createdAt: string;
};

export type Snapshot = {
  id: string;
  title: string;
  author: string;
  createdAt: string;
};

export type Session = {
  id: string;
  url: string;
  title: string;
  createdAt: string;
  expiresAt: string;
  snapshots: Snapshot[];
  comments: Comment[];
};

type SessionMeta = Omit<Session, "snapshots" | "comments">;

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

// Redis が設定されているか（本番 Vercel では自動で入る）
// Vercel の Upstash 統合は KV_REST_API_URL / KV_REST_API_TOKEN という名前で環境変数を追加する
const REDIS_URL =
  process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN =
  process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const isRedisConfigured = Boolean(REDIS_URL && REDIS_TOKEN);

// Vercel のサーバーレスではインスタンス間でメモリが共有されないため、
// 本番で Redis 未設定だと「作った直後にセッションが見つからない」になる
function assertStorageReady(): void {
  if (process.env.VERCEL && !isRedisConfigured) {
    throw new Error(
      "本番では Upstash Redis（KV_REST_API_URL / KV_REST_API_TOKEN）の設定が必要です"
    );
  }
}

// ローカル開発用メモリストア（再起動で消えるが開発用途には十分）
// dev サーバー（Turbopack）では API ルートとページでモジュールが別インスタンスになるため、
// globalThis に載せて全体で共有する
type MemoryStore = {
  meta: Map<string, SessionMeta>;
  comments: Map<string, Comment[]>;
  snapshots: Map<string, Snapshot[]>;
  images: Map<string, string>; // `${sessionId}:${snapshotId}` -> data URL
};
const globalStore = globalThis as unknown as { __feedbackMemory?: MemoryStore };
const memory: MemoryStore = (globalStore.__feedbackMemory ??= {
  meta: new Map(),
  comments: new Map(),
  snapshots: new Map(),
  images: new Map(),
});

async function getRedis() {
  const { Redis } = await import("@upstash/redis");
  return new Redis({ url: REDIS_URL!, token: REDIS_TOKEN! });
}

const metaKey = (id: string) => `session:${id}`;
const commentsKey = (id: string) => `session:${id}:comments`;
const snapshotsKey = (id: string) => `session:${id}:snapshots`;
const imageKey = (id: string, snapshotId: string) =>
  `session:${id}:snapimg:${snapshotId}`;

// Upstash クライアントは JSON を自動で復元するが、文字列のまま返ることもあるため両対応
function asObject<T>(value: unknown): T | null {
  if (value == null) return null;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value as T;
}

function expiryUnixSeconds(meta: SessionMeta): number {
  return Math.ceil(new Date(meta.expiresAt).getTime() / 1000);
}

async function getMeta(id: string): Promise<SessionMeta | null> {
  if (isRedisConfigured) {
    const redis = await getRedis();
    return asObject<SessionMeta>(await redis.get(metaKey(id)));
  }
  return memory.meta.get(id) ?? null;
}

export async function createSession(
  url: string,
  title?: string
): Promise<Session> {
  assertStorageReady();
  const now = new Date();
  const meta: SessionMeta = {
    id: generateId(),
    url: url.startsWith("http") ? url : `https://${url}`,
    title: title || "フィードバックセッション",
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + TTL_MS).toISOString(),
  };
  if (isRedisConfigured) {
    const redis = await getRedis();
    await redis.set(metaKey(meta.id), JSON.stringify(meta));
    await redis.expireat(metaKey(meta.id), expiryUnixSeconds(meta));
  } else {
    memory.meta.set(meta.id, meta);
  }
  return { ...meta, snapshots: [], comments: [] };
}

export async function getSession(id: string): Promise<Session | undefined> {
  assertStorageReady();
  const meta = await getMeta(id);
  if (!meta) return undefined;

  let snapshots: Snapshot[];
  let comments: Comment[];
  if (isRedisConfigured) {
    const redis = await getRedis();
    const [rawSnapshots, rawComments] = await Promise.all([
      redis.hgetall(snapshotsKey(id)),
      redis.lrange(commentsKey(id), 0, -1),
    ]);
    snapshots = Object.values(rawSnapshots ?? {})
      .map((v) => asObject<Snapshot>(v))
      .filter((v): v is Snapshot => v !== null);
    comments = (rawComments ?? [])
      .map((v) => asObject<Comment>(v))
      .filter((v): v is Comment => v !== null);
  } else {
    snapshots = [...(memory.snapshots.get(id) ?? [])];
    comments = [...(memory.comments.get(id) ?? [])];
  }
  snapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ...meta, snapshots, comments };
}

export async function deleteSession(id: string): Promise<boolean> {
  assertStorageReady();
  const meta = await getMeta(id);
  if (!meta) return false;
  if (isRedisConfigured) {
    const redis = await getRedis();
    const rawSnapshots = await redis.hgetall(snapshotsKey(id));
    const snapshotIds = Object.keys(rawSnapshots ?? {});
    await redis.del(
      metaKey(id),
      commentsKey(id),
      snapshotsKey(id),
      ...snapshotIds.map((sid) => imageKey(id, sid))
    );
  } else {
    memory.meta.delete(id);
    memory.comments.delete(id);
    for (const s of memory.snapshots.get(id) ?? []) {
      memory.images.delete(`${id}:${s.id}`);
    }
    memory.snapshots.delete(id);
  }
  return true;
}

export async function addComment(
  sessionId: string,
  input: Omit<Comment, "id" | "createdAt">
): Promise<Comment | null> {
  assertStorageReady();
  const meta = await getMeta(sessionId);
  if (!meta) return null;
  const comment: Comment = {
    ...input,
    id: generateId(),
    createdAt: new Date().toISOString(),
  };
  if (isRedisConfigured) {
    const redis = await getRedis();
    // リストへの追記なので、複数人が同時に送信してもコメントが失われない
    await redis.rpush(commentsKey(sessionId), JSON.stringify(comment));
    await redis.expireat(commentsKey(sessionId), expiryUnixSeconds(meta));
  } else {
    const list = memory.comments.get(sessionId) ?? [];
    list.push(comment);
    memory.comments.set(sessionId, list);
  }
  return comment;
}

export async function addSnapshot(
  sessionId: string,
  input: { title: string; author: string },
  imageDataUrl: string
): Promise<Snapshot | null> {
  assertStorageReady();
  const meta = await getMeta(sessionId);
  if (!meta) return null;
  const snapshot: Snapshot = {
    id: generateId(),
    title: input.title,
    author: input.author,
    createdAt: new Date().toISOString(),
  };
  if (isRedisConfigured) {
    const redis = await getRedis();
    const expiry = expiryUnixSeconds(meta);
    await redis.hset(snapshotsKey(sessionId), {
      [snapshot.id]: JSON.stringify(snapshot),
    });
    await redis.set(imageKey(sessionId, snapshot.id), imageDataUrl);
    await Promise.all([
      redis.expireat(snapshotsKey(sessionId), expiry),
      redis.expireat(imageKey(sessionId, snapshot.id), expiry),
    ]);
  } else {
    const list = memory.snapshots.get(sessionId) ?? [];
    list.push(snapshot);
    memory.snapshots.set(sessionId, list);
    memory.images.set(`${sessionId}:${snapshot.id}`, imageDataUrl);
  }
  return snapshot;
}

export async function getSnapshotImage(
  sessionId: string,
  snapshotId: string
): Promise<string | null> {
  assertStorageReady();
  if (isRedisConfigured) {
    const redis = await getRedis();
    const value = await redis.get(imageKey(sessionId, snapshotId));
    return typeof value === "string" ? value : null;
  }
  return memory.images.get(`${sessionId}:${snapshotId}`) ?? null;
}

export async function deleteSnapshot(
  sessionId: string,
  snapshotId: string
): Promise<boolean> {
  assertStorageReady();
  if (isRedisConfigured) {
    const redis = await getRedis();
    const removed = await redis.hdel(snapshotsKey(sessionId), snapshotId);
    await redis.del(imageKey(sessionId, snapshotId));
    return removed > 0;
  }
  const list = memory.snapshots.get(sessionId) ?? [];
  const next = list.filter((s) => s.id !== snapshotId);
  memory.snapshots.set(sessionId, next);
  memory.images.delete(`${sessionId}:${snapshotId}`);
  return next.length !== list.length;
}
