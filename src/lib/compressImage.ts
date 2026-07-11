// スクリーンショットをアップロード可能なサイズまで縮小・圧縮する（ブラウザ専用）
// Upstash 無料枠のリクエスト上限（1MB）に収まるよう、data URL で最大 90万文字を目標にする

const MAX_DATA_URL_CHARS = 900_000;
const DIMENSION_STEPS = [1600, 1200, 900, 600];
const QUALITY_STEPS = [0.85, 0.7, 0.55, 0.4];

export async function compressImageToDataUrl(file: Blob): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("画像ファイルを選択してください");
  }
  const bitmap = await createImageBitmap(file);
  try {
    for (const maxDimension of DIMENSION_STEPS) {
      const scale = Math.min(
        1,
        maxDimension / Math.max(bitmap.width, bitmap.height)
      );
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("画像の変換に失敗しました");
      // JPEG は透過を持てないため白で塗ってから描画する
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITY_STEPS) {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= MAX_DATA_URL_CHARS) return dataUrl;
      }
    }
    throw new Error(
      "画像を十分に圧縮できませんでした。小さめの画像でお試しください"
    );
  } finally {
    bitmap.close();
  }
}
