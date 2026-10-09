import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 品牌綠 CTA 按鈕。
 *
 * coss 的 default variant 走 `--primary`（中性墨色，coss 預設質感）；
 * 頁面主行動（送分、登入、hero 導向）用這個 wrapper 覆蓋成 `--brand` 綠，
 * 保留 coss 的 inset 高光／彩色投影／按壓態，只換色相。
 */
const brandClasses =
  "border-brand bg-brand text-brand-foreground shadow-brand/24 hover:bg-brand/90 data-pressed:bg-brand/90 *:data-[slot=button-loading-indicator]:text-brand-foreground";

export function BrandButton({ className, ...props }: ButtonProps) {
  return <Button {...props} className={cn(brandClasses, className)} />;
}
