import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BrandButton } from "@/components/brand-button";

const roles = [
  { href: "/student", n: "01", label: "學生端", title: "核對自己的成績", body: "登入後掃紙本 QR，只能讀取本人資料；輸入紙上分數即可比對一致性。", action: "進入學生端" },
  { href: "/m", n: "02", label: "手機端", title: "一支手機完成整班登分", body: "選評量 → 連續掃描 → 點分數即入帳；缺登名單與 CSV 匯出都在同一支 App 裡。", action: "開啟手機登分" },
  { href: "/ta/scan", n: "03", label: "助教端", title: "兩掃完成一筆登分", body: "先掃考卷 QR，再掃 A4 Code128 分數碼；內建防重、覆寫確認與版本衝突。", action: "開始快速登分" },
  { href: "/teacher", n: "04", label: "老師端", title: "從成績看見風險", body: "加權進度、缺漏與預警原因集中呈現；可用課程範本快速建立下一個評量。", action: "查看老師總覽" },
];

const security = [
  { n: "01", title: "Ownership first", body: "學生跨帳號掃描有效 token 仍得到 404。" },
  { n: "02", title: "Safe retries", body: "Idempotency-Key 避免網路重送造成重複登分。" },
  { n: "03", title: "No silent overwrite", body: "樂觀鎖與明確覆寫確認擋下競態條件。" },
  { n: "04", title: "Append-only trail", body: "每次成績變更保留 actor、前後值與時間。" },
];

export default function Home() {
  return (
    <>
      {/* ---- Hero ---- */}
      <section className="page-width grid min-h-[620px] items-center gap-[70px] py-[70px] max-[1000px]:grid-cols-1 max-[1000px]:min-h-0 max-[1000px]:gap-2.5 max-[1000px]:pt-15">
        <div>
          <p className="eyebrow">PAPER → DATA → ACTION</p>
          <h1 className="mt-2.5 mb-6.5 font-heading text-[clamp(43px,5.3vw,70px)] font-medium leading-[1.08] tracking-[-.055em] max-[680px]:text-[42px]">
            讓每一張紙本成績，<br /><em className="text-brand not-italic">安全地回到學生身上。</em>
          </h1>
          <p className="mb-[30px] max-w-[650px] text-[17px] leading-[1.85] text-muted-foreground">
            PaperGrade 以學生專屬 opaque QR 串起紙本作業、助教登分與教師預警；保留紙筆教學的彈性，同時建立可稽核的資料鏈。
          </p>
          <div className="flex flex-wrap gap-2.5">
            <BrandButton size="lg" render={<Link href="/ta/scan" />}>體驗兩階段掃描</BrandButton>
            <Button variant="outline" size="lg" render={<Link href="/teacher" />}>查看風險儀表板</Button>
          </div>
        </div>
        <div className="relative flex h-[430px] items-center justify-center max-[1000px]:h-[360px] max-[680px]:mx-[-60px] max-[680px]:scale-[.77]" aria-label="紙本到成績資料流程示意">
          <div className="absolute inset-x-[15px] inset-y-8 rounded-[50%] bg-[rgba(207,230,215,.55)] blur-[1px] [transform:rotate(-7deg)]" />
          <div className="relative z-[1] flex h-[270px] w-[200px] rotate-[-7deg] flex-col justify-end rounded-[3px] border border-[#d9ded8] bg-white p-7 shadow-[-13px_18px_36px_rgba(31,52,43,.14)]">
            <div className="absolute inset-x-7 top-[38px] grid gap-[15px]">
              <i className="block h-[7px] rounded-[10px] bg-[#e7ebe7]" />
              <i className="block h-[7px] w-[72%] rounded-[10px] bg-[#e7ebe7]" />
              <i className="block h-[7px] rounded-[10px] bg-[#e7ebe7]" />
            </div>
            <div className="mb-3 grid size-[77px] place-items-center self-end border-[7px] border-white bg-[repeating-conic-gradient(#17241f_0_25%,white_0_50%)] bg-[length:15px_15px] text-[10px] text-transparent outline outline-2 outline-[#17241f]">PG</div>
            <span className="mt-3 self-end font-mono text-[9px] tracking-[.1em]">7K9M ···</span>
          </div>
          <div className="z-[2] mx-[-5px] grid size-[42px] place-items-center rounded-full bg-[var(--orange)] text-[22px] text-white shadow-[0_8px_18px_rgba(216,110,59,.25)]">→</div>
          <div className="z-[3] flex min-h-[190px] w-[205px] rotate-4 flex-col rounded-[18px] bg-foreground p-7 text-background shadow-[16px_21px_40px_rgba(18,35,29,.2)]">
            <span className="text-xs text-[#b9cac2]">林安妤</span>
            <strong className="my-[22px] font-heading text-[56px] leading-none">8 <small className="text-base text-[#a9bbb3]">/ 10</small></strong>
            <i className="mt-auto text-[11px] not-italic text-[#82d5b4]">✓ 已安全登記</i>
          </div>
          <div className="absolute right-6 bottom-7 z-[3] rounded-full border border-[#eadab8] bg-[#fff9eb] px-[15px] py-2.5 text-[10px] font-[750] text-[#79603a] shadow-sm [transform:rotate(-2deg)]">不把姓名／學號放進 QR</div>
        </div>
      </section>

      {/* ---- 角色卡 ---- */}
      <section className="page-width py-[60px] pb-[100px]">
        <div className="mb-7 flex items-end justify-between gap-[30px] max-[680px]:flex-col max-[680px]:items-start">
          <div>
            <p className="eyebrow">ONE SYSTEM, FOUR VIEWS</p>
            <h2 className="m-0 font-heading text-[32px] font-medium tracking-[-.025em]">同一筆資料，為每個角色做對的事</h2>
          </div>
          <p className="w-[310px] text-[13px] text-muted-foreground max-[680px]:w-auto">請先從右上角登入：學生用學號、助教與老師用帳號。未登入連到任何工作區都只會回到登入頁。</p>
        </div>
        <div className="grid gap-3.5 min-[1080px]:grid-cols-4 max-[680px]:grid-cols-1 max-[1000px]:grid-cols-3">
          {roles.map((role) => (
            <Link
              href={role.href}
              key={role.n}
              className="flex min-h-[280px] flex-col rounded-xl border border-border bg-card/80 p-6.5 transition-[transform,border-color,box-shadow] hover:-translate-y-[5px] hover:border-[#a4c6b7] hover:shadow-[0_20px_60px_rgba(24,47,38,.09)]"
            >
              <div className="flex items-center justify-between">
                <span className="font-heading text-[#a6b0ab]">{role.n}</span>
                <span className="w-fit rounded-sm bg-accent px-2 py-1 text-[10px] font-extrabold tracking-[.05em] text-brand uppercase">{role.label}</span>
              </div>
              <h3 className="mt-10 mb-2.5 font-heading text-[21px] font-medium min-[1080px]:mt-7">{role.title}</h3>
              <p className="text-[13px] text-muted-foreground">{role.body}</p>
              <strong className="mt-auto text-xs text-brand">
                {role.action} <span className="float-right text-base">↗</span>
              </strong>
            </Link>
          ))}
        </div>
      </section>

      {/* ---- 安全帶 ---- */}
      <section className="border-y border-border bg-secondary text-foreground">
        <div className="page-width grid py-[42px] min-[681px]:grid-cols-4 max-[680px]:grid-cols-1">
          {security.map((item, index) => (
            <div
              key={item.n}
              className={`px-6 max-[680px]:border-b max-[680px]:border-border max-[680px]:px-0 max-[680px]:py-5 ${
                index === 0 ? "min-[681px]:pl-0" : "min-[681px]:border-l min-[681px]:border-border"
              } ${index === security.length - 1 ? "min-[681px]:border-r-0" : ""}`}
            >
              <span className="font-heading text-xs text-brand">{item.n}</span>
              <strong className="my-[7px] block font-heading text-lg">{item.title}</strong>
              <p className="m-0 text-[11px] text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
