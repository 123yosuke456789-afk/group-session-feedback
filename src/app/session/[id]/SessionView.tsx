"use client";

/* eslint-disable @next/next/no-img-element -- スナップショットは API から動的に配信するため next/image は使わない */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Comment, Session, Snapshot } from "@/lib/store";
import { compressImageToDataUrl } from "@/lib/compressImage";

type SessionViewProps = { session: Session };

const AUTHOR_STORAGE_KEY = "feedback-tool-author";

export function SessionView({ session: initialSession }: SessionViewProps) {
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  // "live" = iframe で作品を触る / "snapshots" = 静止画にピンを打つ
  const [viewMode, setViewMode] = useState<"live" | "snapshots">(
    initialSession.snapshots.length > 0 ? "snapshots" : "live"
  );
  const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(
    initialSession.snapshots[0]?.id ?? null
  );
  const [commentMode, setCommentMode] = useState(false);
  const [addingPin, setAddingPin] = useState<{ x: number; y: number } | null>(
    null
  );
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(
    null
  );
  const [commentText, setCommentText] = useState("");
  const [author, setAuthor] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedExport, setCopiedExport] = useState(false);
  const [notice, setNotice] = useState("");
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);

  const imageWrapRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const listItemRefs = useRef(new Map<string, HTMLLIElement>());

  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/session/${session.id}`
      : "";

  const snapshotImageUrl = useCallback(
    (snapshotId: string) =>
      `/api/sessions/${session.id}/snapshots/${snapshotId}`,
    [session.id]
  );

  // 削除されたスナップショットのコメントは表示しない
  const snapshotIds = useMemo(
    () => new Set(session.snapshots.map((s) => s.id)),
    [session.snapshots]
  );
  const visibleComments = useMemo(
    () => session.comments.filter((c) => snapshotIds.has(c.snapshotId)),
    [session.comments, snapshotIds]
  );
  // ピンの通し番号（時系列順）
  const commentNumber = useMemo(() => {
    const numbers = new Map<string, number>();
    visibleComments.forEach((c, i) => numbers.set(c.id, i + 1));
    return numbers;
  }, [visibleComments]);
  const commentsBySnapshot = useMemo(() => {
    const groups = new Map<string, Comment[]>();
    for (const c of visibleComments) {
      const list = groups.get(c.snapshotId) ?? [];
      list.push(c);
      groups.set(c.snapshotId, list);
    }
    return groups;
  }, [visibleComments]);

  const activeSnapshot =
    session.snapshots.find((s) => s.id === activeSnapshotId) ?? null;
  const selectedComment =
    visibleComments.find((c) => c.id === selectedCommentId) ?? null;

  const expiresLabel = (() => {
    const d = new Date(session.expiresAt);
    return Number.isNaN(d.getTime())
      ? null
      : d.toLocaleDateString("ja-JP", { month: "long", day: "numeric" });
  })();

  // 名前を記憶して、次回以降入力を省く
  useEffect(() => {
    try {
      const saved = localStorage.getItem(AUTHOR_STORAGE_KEY);
      if (saved) setAuthor(saved);
    } catch {
      // localStorage が使えない環境では無視
    }
  }, []);
  const handleAuthorChange = (value: string) => {
    setAuthor(value);
    try {
      localStorage.setItem(AUTHOR_STORAGE_KEY, value);
    } catch {
      // ignore
    }
  };

  const refreshSession = useCallback(async () => {
    const res = await fetch(`/api/sessions/${session.id}`);
    if (res.ok) {
      const data = await res.json();
      setSession(data);
    }
  }, [session.id]);

  useEffect(() => {
    const t = setInterval(refreshSession, 5000);
    return () => clearInterval(t);
  }, [refreshSession]);

  // 表示中のスナップショットが（他の人に）削除されたら別のものに切り替える
  useEffect(() => {
    if (
      activeSnapshotId &&
      !session.snapshots.some((s) => s.id === activeSnapshotId)
    ) {
      setActiveSnapshotId(session.snapshots.at(-1)?.id ?? null);
      setAddingPin(null);
    }
  }, [session.snapshots, activeSnapshotId]);

  const uploadSnapshot = useCallback(
    async (file: Blob) => {
      setUploading(true);
      setNotice("");
      try {
        const image = await compressImageToDataUrl(file);
        const res = await fetch(`/api/sessions/${session.id}/snapshots`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            image,
            title: `スナップショット ${session.snapshots.length + 1}`,
            author: author.trim() || "匿名",
          }),
        });
        if (!res.ok) {
          throw new Error(
            (await res.json()).error || "アップロードに失敗しました"
          );
        }
        const snapshot: Snapshot = await res.json();
        setSession((s) => ({ ...s, snapshots: [...s.snapshots, snapshot] }));
        setViewMode("snapshots");
        setActiveSnapshotId(snapshot.id);
        setSelectedCommentId(null);
        setAddingPin(null);
      } catch (err) {
        setNotice(
          err instanceof Error ? err.message : "アップロードに失敗しました"
        );
      } finally {
        setUploading(false);
      }
    },
    [session.id, session.snapshots.length, author]
  );

  // ⌘+V / Ctrl+V でスクリーンショットを貼り付け
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) =>
        i.type.startsWith("image/")
      );
      if (!item) return;
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        void uploadSnapshot(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [uploadSnapshot]);

  // ピン追加フォームが見える位置までスクロール（特にモバイル）
  useEffect(() => {
    if (addingPin) {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [addingPin]);

  // レビュー中にコメント数が変わったときの範囲外ガード
  useEffect(() => {
    if (reviewIndex !== null && reviewIndex >= visibleComments.length) {
      setReviewIndex(
        visibleComments.length ? visibleComments.length - 1 : null
      );
    }
  }, [reviewIndex, visibleComments.length]);

  const copyShareLink = () => {
    if (!shareUrl) return;
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
      })
      .catch(() => setNotice("クリップボードにコピーできませんでした"));
  };

  const jumpToComment = useCallback((comment: Comment) => {
    setViewMode("snapshots");
    setActiveSnapshotId(comment.snapshotId);
    setSelectedCommentId(comment.id);
    setAddingPin(null);
    requestAnimationFrame(() => {
      listItemRefs.current
        .get(comment.id)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, []);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!commentMode || !imageWrapRef.current || addingPin) return;
    const rect = imageWrapRef.current.getBoundingClientRect();
    const x = Math.min(
      100,
      Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)
    );
    const y = Math.min(
      100,
      Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)
    );
    setAddingPin({ x, y });
    setSelectedCommentId(null);
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingPin || !activeSnapshotId || !commentText.trim()) return;
    setSending(true);
    try {
      const res = await fetch(`/api/sessions/${session.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          snapshotId: activeSnapshotId,
          x: addingPin.x,
          y: addingPin.y,
          text: commentText.trim(),
          author: author.trim() || "匿名",
        }),
      });
      if (!res.ok) {
        throw new Error((await res.json()).error || "送信に失敗しました");
      }
      const newComment: Comment = await res.json();
      setSession((s) => ({ ...s, comments: [...s.comments, newComment] }));
      setAddingPin(null);
      setCommentText("");
      setSelectedCommentId(newComment.id);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "コメントの送信に失敗しました"
      );
    } finally {
      setSending(false);
    }
  };

  const cancelAdd = () => {
    setAddingPin(null);
    setCommentText("");
  };

  const startReview = () => {
    if (visibleComments.length === 0) return;
    setCommentMode(false);
    setAddingPin(null);
    setReviewIndex(0);
    jumpToComment(visibleComments[0]);
  };
  const moveReview = (delta: number) => {
    if (reviewIndex === null) return;
    const next = Math.min(
      Math.max(reviewIndex + delta, 0),
      visibleComments.length - 1
    );
    setReviewIndex(next);
    const comment = visibleComments[next];
    if (comment) jumpToComment(comment);
  };

  const exportMarkdown = () => {
    const lines: string[] = [
      `# ${session.title}`,
      "",
      `- 作品URL: ${session.url}`,
      `- 日時: ${new Date(session.createdAt).toLocaleString("ja-JP")}`,
      `- コメント: ${visibleComments.length}件`,
    ];
    for (const snap of session.snapshots) {
      const comments = commentsBySnapshot.get(snap.id) ?? [];
      lines.push("", `## ${snap.title}`, "");
      if (comments.length === 0) {
        lines.push("（コメントなし）");
        continue;
      }
      for (const c of comments) {
        lines.push(
          `- **#${commentNumber.get(c.id)} ${c.author}**（${new Date(
            c.createdAt
          ).toLocaleString("ja-JP")}）`
        );
        for (const line of c.text.split("\n")) lines.push(`  ${line}`);
      }
    }
    navigator.clipboard
      .writeText(lines.join("\n"))
      .then(() => {
        setCopiedExport(true);
        setTimeout(() => setCopiedExport(false), 2000);
      })
      .catch(() => setNotice("クリップボードにコピーできませんでした"));
  };

  const handleDeleteSession = async () => {
    if (
      !window.confirm(
        "このセッションを削除します。スナップショットとコメントもすべて消えます。よろしいですか？"
      )
    ) {
      return;
    }
    const res = await fetch(`/api/sessions/${session.id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      router.push("/");
    } else {
      setNotice("セッションの削除に失敗しました");
    }
  };

  const handleDeleteSnapshot = async (snapshot: Snapshot) => {
    const count = (commentsBySnapshot.get(snapshot.id) ?? []).length;
    const warning = count > 0 ? `（コメント${count}件も見えなくなります）` : "";
    if (!window.confirm(`「${snapshot.title}」を削除します${warning}。よろしいですか？`)) {
      return;
    }
    const res = await fetch(
      `/api/sessions/${session.id}/snapshots/${snapshot.id}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      setSession((s) => ({
        ...s,
        snapshots: s.snapshots.filter((x) => x.id !== snapshot.id),
      }));
    } else {
      setNotice("スナップショットの削除に失敗しました");
    }
  };

  const openFilePicker = () => fileInputRef.current?.click();

  const activeSnapshotComments = activeSnapshot
    ? commentsBySnapshot.get(activeSnapshot.id) ?? []
    : [];

  return (
    <div className="flex min-h-screen flex-col bg-slate-100 dark:bg-slate-900">
      {/* 隠しファイル入力（スクショの追加用） */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void uploadSnapshot(file);
          e.target.value = "";
        }}
      />

      {/* ヘッダー */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-800">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold text-slate-800 dark:text-slate-100">
            {session.title}
          </h1>
          <p className="truncate text-sm text-slate-500 dark:text-slate-400">
            {session.url}
          </p>
          <p className="mt-1 truncate text-xs text-slate-400 dark:text-slate-500">
            <a
              href={session.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-emerald-600 hover:underline dark:text-emerald-400"
            >
              作品を新しいタブで開く
            </a>
            {expiresLabel && <span> ・ {expiresLabel}に自動削除されます</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-full bg-emerald-100 px-3 py-1 text-sm text-emerald-800 sm:inline dark:bg-emerald-900/50 dark:text-emerald-200">
            {visibleComments.length} 件のコメント
          </span>
          <button
            type="button"
            onClick={copyShareLink}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copiedLink ? "コピーしました" : "招待リンクをコピー"}
          </button>
          <Link
            href="/"
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            トップへ
          </Link>
        </div>
      </header>

      {/* エラー等の通知 */}
      {notice && (
        <div className="flex items-center justify-between gap-2 bg-red-50 px-4 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">
          <span role="alert">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            className="shrink-0 font-medium underline"
          >
            閉じる
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 作品エリア */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* タブ */}
          <div className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setViewMode("live");
                setCommentMode(false);
                setAddingPin(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                viewMode === "live"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              🖱 作品を触る
            </button>
            <button
              type="button"
              onClick={() => setViewMode("snapshots")}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                viewMode === "snapshots"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
              }`}
            >
              📌 スナップショット（{session.snapshots.length}）
            </button>
            <div className="ml-auto flex items-center gap-2">
              {uploading && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  画像を保存中…
                </span>
              )}
              <button
                type="button"
                onClick={openFilePicker}
                disabled={uploading}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                ＋ スクショを追加
              </button>
            </div>
          </div>

          {/* コンテンツ（ドロップでスクショ追加） */}
          <div
            className="relative min-h-[50vh] flex-1 lg:min-h-0"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = Array.from(e.dataTransfer.files).find((f) =>
                f.type.startsWith("image/")
              );
              if (file) void uploadSnapshot(file);
            }}
          >
            {/* ライブ表示（タブを切り替えても作品の状態が消えないよう、常にマウントしたまま隠す） */}
            <div
              className={`absolute inset-0 ${viewMode === "live" ? "" : "hidden"}`}
            >
              <iframe
                src={session.url}
                title="共有作品"
                className="h-full w-full border-0 bg-white"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              />
            </div>

            {/* スナップショット表示 */}
            {viewMode === "snapshots" && (
              <div className="absolute inset-0 flex flex-col bg-slate-200 dark:bg-slate-800/60">
                <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
                  {activeSnapshot ? (
                    <div ref={imageWrapRef} className="relative shadow-lg">
                      <img
                        src={snapshotImageUrl(activeSnapshot.id)}
                        alt={activeSnapshot.title}
                        className="block max-w-full select-none"
                        style={{ maxHeight: "calc(100vh - 320px)" }}
                        draggable={false}
                      />
                      {commentMode && (
                        <div
                          className="absolute inset-0 cursor-crosshair"
                          onClick={handleImageClick}
                          onKeyDown={() => {}}
                          role="button"
                          tabIndex={0}
                          aria-label="クリックでピンを追加"
                        />
                      )}
                      {activeSnapshotComments.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`absolute z-10 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-xs font-bold text-white shadow-md transition hover:scale-110 ${
                            selectedCommentId === c.id
                              ? "bg-emerald-600 ring-4 ring-emerald-300 dark:ring-emerald-700"
                              : "bg-amber-500 hover:bg-amber-600"
                          }`}
                          style={{ left: `${c.x}%`, top: `${c.y}%` }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCommentId(
                              selectedCommentId === c.id ? null : c.id
                            );
                            setAddingPin(null);
                            listItemRefs.current
                              .get(c.id)
                              ?.scrollIntoView({
                                block: "nearest",
                                behavior: "smooth",
                              });
                          }}
                          aria-label={`コメント ${commentNumber.get(c.id)}: ${c.text.slice(0, 30)}`}
                        >
                          {commentNumber.get(c.id)}
                        </button>
                      ))}
                      {addingPin && (
                        <div
                          className="absolute z-10 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-emerald-500 bg-white dark:bg-slate-800"
                          style={{
                            left: `${addingPin.x}%`,
                            top: `${addingPin.y}%`,
                          }}
                        />
                      )}
                    </div>
                  ) : (
                    <div className="max-w-md rounded-2xl border border-dashed border-slate-400 bg-white/70 p-8 text-center dark:border-slate-600 dark:bg-slate-800/70">
                      <p className="mb-2 text-3xl">📸</p>
                      <p className="mb-2 font-medium text-slate-700 dark:text-slate-200">
                        スナップショットがまだありません
                      </p>
                      <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
                        作品のスクリーンショットを撮って（Mac: ⌘+Shift+4）、
                        この画面で ⌘+V を押すと貼り付けられます。
                        ドラッグ&ドロップやファイル選択でも追加できます。
                      </p>
                      <button
                        type="button"
                        onClick={openFilePicker}
                        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                      >
                        画像ファイルを選択
                      </button>
                    </div>
                  )}
                </div>

                {/* ピン追加モードの切り替え */}
                {activeSnapshot && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-28 z-20 flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setCommentMode((m) => !m);
                        setAddingPin(null);
                      }}
                      className={`pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium shadow-lg transition ${
                        commentMode
                          ? "bg-emerald-600 text-white hover:bg-emerald-700"
                          : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-700 dark:text-slate-200"
                      }`}
                    >
                      {commentMode
                        ? "📌 クリックでピンを追加中（終了する）"
                        : "💬 ピンを追加する"}
                    </button>
                  </div>
                )}

                {/* サムネイル一覧 */}
                <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-slate-300 bg-white/90 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/90">
                  {session.snapshots.map((snap) => (
                    <div key={snap.id} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSnapshotId(snap.id);
                          setAddingPin(null);
                          setSelectedCommentId(null);
                        }}
                        className={`block overflow-hidden rounded border-2 transition ${
                          snap.id === activeSnapshotId
                            ? "border-emerald-500"
                            : "border-transparent hover:border-slate-300 dark:hover:border-slate-500"
                        }`}
                        aria-label={snap.title}
                      >
                        <img
                          src={snapshotImageUrl(snap.id)}
                          alt={snap.title}
                          className="h-16 w-24 object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSnapshot(snap)}
                        className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-600 text-xs text-white shadow hover:bg-red-600"
                        aria-label={`${snap.title} を削除`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={openFilePicker}
                    disabled={uploading}
                    className="flex h-16 w-24 shrink-0 items-center justify-center rounded border border-dashed border-slate-400 text-2xl text-slate-400 hover:border-emerald-500 hover:text-emerald-500 disabled:opacity-50 dark:border-slate-600"
                    aria-label="スナップショットを追加"
                  >
                    ＋
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 右サイド: コメント一覧 & 追加フォーム */}
        <aside className="flex w-full shrink-0 flex-col border-t border-slate-200 bg-white lg:w-96 lg:border-l lg:border-t-0 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex max-h-[50vh] min-h-0 flex-1 flex-col lg:max-h-none">
            {/* レビューモード */}
            <div className="shrink-0 border-b border-slate-200 p-3 dark:border-slate-700">
              {reviewIndex === null ? (
                <button
                  type="button"
                  onClick={startReview}
                  disabled={visibleComments.length === 0}
                  className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                >
                  ▶ レビューモード（コメントを順番に見る）
                </button>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-medium text-indigo-700 dark:text-indigo-300">
                      レビュー中 {reviewIndex + 1} / {visibleComments.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setReviewIndex(null)}
                      className="text-xs text-slate-500 underline dark:text-slate-400"
                    >
                      終了
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => moveReview(-1)}
                      disabled={reviewIndex === 0}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      ← 前へ
                    </button>
                    <button
                      type="button"
                      onClick={() => moveReview(1)}
                      disabled={reviewIndex >= visibleComments.length - 1}
                      className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40"
                    >
                      次へ →
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 追加フォーム（ピン位置を指定したとき） */}
            {addingPin && activeSnapshot && (
              <div
                ref={formRef}
                className="shrink-0 border-b border-slate-200 p-4 dark:border-slate-700"
              >
                <p className="mb-3 text-sm font-medium text-slate-600 dark:text-slate-400">
                  「{activeSnapshot.title}」のこの位置にコメント
                </p>
                <form onSubmit={handleSubmitComment} className="space-y-3">
                  <input
                    type="text"
                    placeholder="名前（任意）"
                    value={author}
                    onChange={(e) => handleAuthorChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                  />
                  <textarea
                    placeholder="フィードバックを入力..."
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    rows={3}
                    required
                    autoFocus
                    className="w-full resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={cancelAdd}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                    >
                      キャンセル
                    </button>
                    <button
                      type="submit"
                      disabled={sending || !commentText.trim()}
                      className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {sending ? "送信中…" : "送信"}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* コメント一覧（スナップショットごと） */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <p className="mb-3 text-sm font-medium text-slate-500 dark:text-slate-400">
                {session.snapshots.length === 0
                  ? "まず作品のスクショを撮って、この画面に ⌘+V で貼り付けてください"
                  : commentMode
                    ? "スナップショット上をクリックすると、その位置にピンを追加できます"
                    : "「💬 ピンを追加する」を押すと、スナップショットにコメントできます"}
              </p>
              {visibleComments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-sm text-slate-500 dark:border-slate-600 dark:text-slate-400">
                  まだコメントはありません
                </div>
              ) : (
                session.snapshots.map((snap) => {
                  const comments = commentsBySnapshot.get(snap.id) ?? [];
                  if (comments.length === 0) return null;
                  return (
                    <div key={snap.id} className="mb-4">
                      <button
                        type="button"
                        onClick={() => {
                          setViewMode("snapshots");
                          setActiveSnapshotId(snap.id);
                        }}
                        className="mb-2 flex w-full items-center gap-2 text-left"
                      >
                        <img
                          src={snapshotImageUrl(snap.id)}
                          alt=""
                          className="h-8 w-12 shrink-0 rounded object-cover"
                        />
                        <span className="truncate text-sm font-semibold text-slate-700 dark:text-slate-200">
                          {snap.title}
                        </span>
                        <span className="shrink-0 text-xs text-slate-400">
                          {comments.length}件
                        </span>
                      </button>
                      <ul className="space-y-2">
                        {comments.map((c) => (
                          <li
                            key={c.id}
                            ref={(el) => {
                              if (el) listItemRefs.current.set(c.id, el);
                              else listItemRefs.current.delete(c.id);
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => jumpToComment(c)}
                              className={`w-full rounded-lg border p-3 text-left transition ${
                                selectedCommentId === c.id
                                  ? "border-emerald-500 bg-emerald-50 dark:border-emerald-600 dark:bg-emerald-900/20"
                                  : "border-slate-200 bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/50"
                              }`}
                            >
                              <div className="mb-1 flex items-center gap-2">
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white">
                                  {commentNumber.get(c.id)}
                                </span>
                                <span className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">
                                  {c.author}
                                </span>
                                <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500">
                                  {new Date(c.createdAt).toLocaleTimeString(
                                    "ja-JP",
                                    { hour: "2-digit", minute: "2-digit" }
                                  )}
                                </span>
                              </div>
                              <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
                                {c.text}
                              </p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })
              )}
            </div>

            {/* フッター: エクスポート & 削除 */}
            <div className="shrink-0 space-y-2 border-t border-slate-200 p-3 dark:border-slate-700">
              <button
                type="button"
                onClick={exportMarkdown}
                disabled={visibleComments.length === 0}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copiedExport
                  ? "コピーしました"
                  : "📋 コメントを Markdown でコピー"}
              </button>
              <button
                type="button"
                onClick={handleDeleteSession}
                className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-900/20"
              >
                セッションを削除
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* 選択したピンのポップオーバー（モバイル用） */}
      {selectedComment && !addingPin && (
        <div
          className="fixed inset-x-4 bottom-4 z-30 rounded-xl border border-slate-200 bg-white p-4 shadow-lg lg:hidden dark:border-slate-700 dark:bg-slate-800"
          role="dialog"
          aria-label="コメント内容"
        >
          <p className="mb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            #{commentNumber.get(selectedComment.id)} {selectedComment.author} ·{" "}
            {new Date(selectedComment.createdAt).toLocaleString("ja-JP")}
          </p>
          <p className="whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
            {selectedComment.text}
          </p>
          <button
            type="button"
            onClick={() => setSelectedCommentId(null)}
            className="mt-3 w-full rounded-lg border border-slate-300 py-2 text-sm text-slate-600 dark:border-slate-600 dark:text-slate-300"
          >
            閉じる
          </button>
        </div>
      )}
    </div>
  );
}
