import Link from "next/link";

const roles = [
  { href: "/student", n: "01", label: "學生端", title: "核對自己的成績", body: "登入後掃紙本 QR，只能讀取本人資料；輸入紙上分數即可比對一致性。", action: "進入學生端" },
  { href: "/m", n: "02", label: "手機端", title: "一支手機完成整班登分", body: "選評量 → 連續掃描 → 點分數即入帳；缺登名單與 CSV 匯出都在同一支 App 裡。", action: "開啟手機登分" },
  { href: "/ta/scan", n: "03", label: "助教端", title: "兩掃完成一筆登分", body: "先掃考卷 QR，再掃 A4 Code128 分數碼；內建防重、覆寫確認與版本衝突。", action: "開始快速登分" },
  { href: "/teacher", n: "04", label: "老師端", title: "從成績看見風險", body: "加權進度、缺漏與預警原因集中呈現；可用課程範本快速建立下一個評量。", action: "查看老師總覽" },
];

export default function Home() {
  return (
    <>
      <section className="hero page-width">
        <div className="hero-copy">
          <p className="eyebrow">PAPER → DATA → ACTION</p>
          <h1>讓每一張紙本成績，<br /><em>安全地回到學生身上。</em></h1>
          <p className="hero-lede">PaperGrade 以學生專屬 opaque QR 串起紙本作業、助教登分與教師預警；保留紙筆教學的彈性，同時建立可稽核的資料鏈。</p>
          <div className="button-row"><Link className="button primary" href="/ta/scan">體驗兩階段掃描</Link><Link className="button secondary" href="/teacher">查看風險儀表板</Link></div>
        </div>
        <div className="hero-visual" aria-label="紙本到成績資料流程示意">
          <div className="paper-sheet"><div className="paper-lines"><i /><i /><i /></div><div className="fake-qr">PG</div><span>7K9M ···</span></div>
          <div className="flow-arrow">→</div>
          <div className="data-card"><span>林安妤</span><strong>8 <small>/ 10</small></strong><i>✓ 已安全登記</i></div>
          <div className="trust-chip">不把姓名／學號放進 QR</div>
        </div>
      </section>

      <section className="role-section page-width">
        <div className="section-heading"><div><p className="eyebrow">ONE SYSTEM, FOUR VIEWS</p><h2>同一筆資料，為每個角色做對的事</h2></div><p>請先從右上角登入：學生用學號、助教與老師用帳號。未登入連到任何工作區都只會回到登入頁。</p></div>
        <div className="role-grid">
          {roles.map((role) => <Link href={role.href} className="role-card" key={role.n}><div><span className="role-number">{role.n}</span><span className="category-pill">{role.label}</span></div><h3>{role.title}</h3><p>{role.body}</p><strong>{role.action} <span>↗</span></strong></Link>)}
        </div>
      </section>

      <section className="security-band">
        <div className="page-width security-grid"><div><span>01</span><strong>Ownership first</strong><p>學生跨帳號掃描有效 token 仍得到 404。</p></div><div><span>02</span><strong>Safe retries</strong><p>Idempotency-Key 避免網路重送造成重複登分。</p></div><div><span>03</span><strong>No silent overwrite</strong><p>樂觀鎖與明確覆寫確認擋下競態條件。</p></div><div><span>04</span><strong>Append-only trail</strong><p>每次成績變更保留 actor、前後值與時間。</p></div></div>
      </section>
    </>
  );
}
