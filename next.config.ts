import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 同じ Wi‑Fi の他端末（例: 192.168.3.192）から開発サーバーにアクセスするために必要
  allowedDevOrigins: ["192.168.3.192", "localhost"],
  // 開発中に左下に出る Next.js のツールアイコン（英語のみ・日本語化不可）を非表示にする
  devIndicators: false,
};

export default nextConfig;
