/*
 * data.js — PaperGrade Demo seed data
 * ------------------------------------------------------------------
 * Pure data only. No PII ever enters a QR payload (spec §2.1): the QR
 * carries `PGD:<token>` and nothing else. Names / student numbers live
 * on the printed label as human-readable text, and in this file, but
 * never inside the QR.
 *
 * Roster: the real 管理學 2026 class (53 students) exported from
 * data/grades.db, so the six paper stacks fill to 9/9/9/9/9/8 exactly as
 * docs/qr-paper-workflow.md §6.3 specifies. We only READ that DB once to
 * seed this static file — the demo never writes back to it.
 *
 * Exposed as a global so index.html can load it with a plain <script>
 * tag and no build step (action plan §7.1).
 */
window.PaperGradeData = {
  // The single demo assessment. "Locked assessment mode" (MVP #12) means
  // the scanner only accepts tokens minted for THIS assessment id.
  assessment: {
    id: 'mgt-w07-demo',
    courseName: '管理學 2026 Spring',
    courseCode: 'MGT',
    // assessment_code printed on every label + emitted in the manifest.
    code: 'MGT-W07',
    title: 'W07 臨時學習單 Demo',
    maxScore: 10,
    // generation_mode per data-model §10.5 — this demo showcases the
    // "teacher handed me a worksheet 10 minutes before class" flow.
    generationMode: 'emergency_label_sheet',
    paperRequired: true,
  },

  // Paper stacks (紙本分堆) are deliberately SEPARATE from course groups
  // (spec §6.3): printing/handout uses A–F, course discussion uses the
  // 10 project groups. Each stack pairs a text code with a shape + grey
  // pattern so it survives black-and-white photocopying (spec §6.2).
  stacks: [
    { code: 'A', shape: '●', shapeName: '圓形', target: 9 },
    { code: 'B', shape: '▲', shapeName: '三角形', target: 9 },
    { code: 'C', shape: '■', shapeName: '正方形', target: 9 },
    { code: 'D', shape: '◆', shapeName: '菱形', target: 9 },
    { code: 'E', shape: '⬟', shapeName: '五邊形', target: 9 },
    { code: 'F', shape: '⬢', shapeName: '六邊形', target: 8 },
  ],

  // Token charset (spec §3.3): Base32-ish, confusable characters removed.
  // Excludes 0/O, 1/I, and L so a human can read a token off paper and
  // retype it without ambiguity. 8 digits + 23 letters = 31 symbols.
  tokenAlphabet: '23456789ABCDEFGHJKMNPQRSTUVWXYZ',

  // The 53-student roster, ordered by student number (= print order).
  roster: [
    { studentNo: '111213060', name: '李晉瑋', department: '資管系4' },
    { studentNo: '112213011', name: '鄒傑丞', department: '資管系3' },
    { studentNo: '112213071', name: '陳尚珩', department: '資管系3' },
    { studentNo: '112453006', name: '鄧兆凱', department: '教院學士班3' },
    { studentNo: '113108048', name: '吳雅惠', department: '東南亞系2' },
    { studentNo: '113213002', name: '文鈺棼', department: '資管系2' },
    { studentNo: '113213005', name: '莫舒安', department: '資管系2' },
    { studentNo: '113213006', name: '劉采蓁', department: '資管系2' },
    { studentNo: '113213009', name: '葉勝豪', department: '資管系2' },
    { studentNo: '113213010', name: '馮懷立', department: '資管系2' },
    { studentNo: '113213011', name: '陳芃叡', department: '資管系2' },
    { studentNo: '113213012', name: '武妤漩', department: '資管系2' },
    { studentNo: '113213013', name: '蔡承軒', department: '資管系2' },
    { studentNo: '113213014', name: '邱郁傑', department: '資管系2' },
    { studentNo: '113213015', name: '王世儀', department: '資管系2' },
    { studentNo: '113213016', name: '鍾頌恩', department: '資管系2' },
    { studentNo: '113213018', name: '余采霏', department: '資管系2' },
    { studentNo: '113213019', name: '鍾宜軒', department: '資管系2' },
    { studentNo: '113213020', name: '陳孝齊', department: '資管系2' },
    { studentNo: '113213021', name: '陳昱維', department: '資管系2' },
    { studentNo: '113213022', name: '鄭禹岑', department: '資管系2' },
    { studentNo: '113213023', name: '林毓琦', department: '資管系2' },
    { studentNo: '113213027', name: '蔡育儒', department: '資管系2' },
    { studentNo: '113213028', name: '許耘芯', department: '資管系2' },
    { studentNo: '113213029', name: '張靖程', department: '資管系2' },
    { studentNo: '113213033', name: '王齡玉', department: '資管系2' },
    { studentNo: '113213035', name: '陳奕凱', department: '資管系2' },
    { studentNo: '113213036', name: '李關關', department: '資管系2' },
    { studentNo: '113213037', name: '陳芝妮', department: '資管系2' },
    { studentNo: '113213041', name: '蔡褍潔', department: '資管系2' },
    { studentNo: '113213044', name: '謝翰程', department: '資管系2' },
    { studentNo: '113213045', name: '鄧俞明', department: '資管系2' },
    { studentNo: '113213053', name: '張婷婷', department: '資管系2' },
    { studentNo: '113213054', name: '卓進幸', department: '資管系2' },
    { studentNo: '113213055', name: '賴承妍', department: '資管系2' },
    { studentNo: '113213057', name: '張媛淇', department: '資管系2' },
    { studentNo: '113213058', name: '楊懷瑾', department: '資管系2' },
    { studentNo: '113213061', name: '張庭綸', department: '資管系2' },
    { studentNo: '113213062', name: '鄭丞鈞', department: '資管系2' },
    { studentNo: '113213063', name: '林昀燕', department: '資管系2' },
    { studentNo: '113213064', name: '盧德展', department: '資管系2' },
    { studentNo: '113213065', name: '謝承道', department: '資管系2' },
    { studentNo: '113213066', name: '施子揚', department: '資管系2' },
    { studentNo: '113213067', name: '劉宜欣', department: '資管系2' },
    { studentNo: '113213068', name: '許恩齊', department: '資管系2' },
    { studentNo: '113213069', name: '蘇資晉', department: '資管系2' },
    { studentNo: '113213071', name: '沈睿恆', department: '資管系2' },
    { studentNo: '113213074', name: '陳龍華', department: '資管系2' },
    { studentNo: '113213075', name: '柯宥澤', department: '資管系2' },
    { studentNo: '113213078', name: '薛正裕', department: '資管系2' },
    { studentNo: '113213081', name: '何彥緻', department: '資管系2' },
    { studentNo: '113328021', name: '趙祖珩', department: '應光系2' },
    { studentNo: '113453018', name: '蔡沂璇', department: '教院學士班2' },
  ],
};
