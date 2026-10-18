import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Next dev 的 DNS-rebinding 防護只放行 localhost 系 origin；從 tailnet 打進來時
  // Origin 是 100.66.38.77 / *.ts.net，API 會被回 404 "Invalid URL"（頁面仍 200）。
  // 只影響 dev（`next build` 後不適用），且只開這台機器自己的 tailnet 位址。
  allowedDevOrigins: ["100.66.38.77", "regchiens-mac-mini.taild2b75.ts.net"],
};

export default nextConfig;
