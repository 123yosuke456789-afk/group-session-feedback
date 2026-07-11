import { NextResponse } from "next/server";
import { deleteSnapshot, getSnapshotImage } from "@/lib/store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; snapshotId: string }> }
) {
  const { id, snapshotId } = await params;
  const dataUrl = await getSnapshotImage(id, snapshotId);
  if (!dataUrl) {
    return NextResponse.json({ error: "画像が見つかりません" }, { status: 404 });
  }
  const match = dataUrl.match(/^data:(image\/[\w.+-]+);base64,([\s\S]*)$/);
  if (!match) {
    return NextResponse.json({ error: "画像データが壊れています" }, { status: 500 });
  }
  const bytes = Buffer.from(match[2], "base64");
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": match[1],
      // 画像は不変なので長くキャッシュしてよい（ポーリングのたびに再取得させない）
      "Cache-Control": "public, max-age=604800, immutable",
    },
  });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; snapshotId: string }> }
) {
  const { id, snapshotId } = await params;
  const deleted = await deleteSnapshot(id, snapshotId);
  if (!deleted) {
    return NextResponse.json(
      { error: "スナップショットが見つかりません" },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true });
}
