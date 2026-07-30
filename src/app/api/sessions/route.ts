import { NextResponse } from "next/server";
import { createSession } from "@/lib/store";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const url = body?.url?.trim();
    const title = body?.title?.trim();
    if (!url) {
      return NextResponse.json(
        { error: "URLを入力してください" },
        { status: 400 }
      );
    }
    const session = await createSession(url, title || undefined);
    return NextResponse.json(session);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "リクエストの処理に失敗しました";
    const isConfigError = message.includes("Upstash Redis");
    return NextResponse.json(
      { error: isConfigError ? message : "リクエストの処理に失敗しました" },
      { status: isConfigError ? 503 : 500 }
    );
  }
}
