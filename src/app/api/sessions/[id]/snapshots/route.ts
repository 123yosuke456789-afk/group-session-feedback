import { NextResponse } from "next/server";
import { addSnapshot } from "@/lib/store";

// Upstash 無料枠のリクエスト上限（1MB）に収める
// クライアント側で 90万文字以下を目標に圧縮している（src/lib/compressImage.ts）
const MAX_IMAGE_CHARS = 1_000_000;
const DATA_URL_PATTERN = /^data:image\/(png|jpeg|webp);base64,/;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { image, title, author } = body ?? {};
    if (typeof image !== "string" || !DATA_URL_PATTERN.test(image)) {
      return NextResponse.json(
        { error: "image は data URL（png/jpeg/webp）で送ってください" },
        { status: 400 }
      );
    }
    if (image.length > MAX_IMAGE_CHARS) {
      return NextResponse.json(
        { error: "画像が大きすぎます。小さめの画像でお試しください" },
        { status: 413 }
      );
    }
    const snapshot = await addSnapshot(
      id,
      {
        title:
          typeof title === "string" && title.trim()
            ? title.trim()
            : "スナップショット",
        author:
          typeof author === "string" && author.trim() ? author.trim() : "匿名",
      },
      image
    );
    if (!snapshot) {
      return NextResponse.json(
        { error: "セッションが見つかりません" },
        { status: 404 }
      );
    }
    return NextResponse.json(snapshot);
  } catch {
    return NextResponse.json(
      { error: "スナップショットの追加に失敗しました" },
      { status: 500 }
    );
  }
}
