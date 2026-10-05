import type { Metadata } from "next";

export const metadata: Metadata = { title: "1–10 分 Code128 成績表" };

export default function ScoreSheetPage() {
  const scores = Array.from({ length: 10 }, (_, index) => index + 1);
  return (
    <div className="score-sheet-page">
      <header><div><p className="eyebrow">PAPERGRADE SCORE SHEET</p><h1>1–10 分快速登分條碼</h1></div><div><strong>Code 128</strong><span>掃描值格式：PGSCORE:n</span></div></header>
      <p className="print-instruction">助教先掃學生紙本 QR，再掃下方對應分數。列印請使用 A4、100% 比例，避免「符合頁面」。</p>
      <section className="barcode-grid">
        {scores.map((score) => <article key={score}><strong>{score}</strong><img src={`/api/barcodes/code128?value=${encodeURIComponent(`PGSCORE:${score}`)}`} alt={`${score} 分 Code128 條碼`} /><span>{score} / 10</span></article>)}
      </section>
      <footer><span>PaperGrade · 管理學</span><span>若條碼污損，可在快速登分頁手動輸入 PGSCORE:n</span></footer>
    </div>
  );
}
