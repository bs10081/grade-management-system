import { Pool } from "pg";
import {
  generateInitialPassword,
  listCredentialSubjects,
  setUsername,
  upsertCredential,
} from "@/lib/auth/credentials";

/**
 * 帳號與密碼的維運入口（`PAPERGRADE_AUTH_MODE=local`）。
 *
 * 慣例與 `scripts/import_la_roster.py` 那一組相同：**預設 dry-run，要寫入必須
 * 明確給 `--commit`**；一次一個動作，失敗就結束，不留下半套狀態。
 *
 *   npm run auth:credentials -- --list
 *   npm run auth:credentials -- --user user-ta --username ta-mingche --password '...' --commit
 *   npm run auth:credentials -- --student-id 113213001 --generate --commit
 *   npm run auth:credentials -- --bootstrap-students --commit
 *
 * 憑證不是課程層資料，因此不寫 `audit_events`（該表以 course_id 為必要欄）；
 * 變更一律印到 stdout，由維運端自行保存。初始密碼只在這一次輸出，
 * 資料庫裡只有 scrypt 雜湊。
 */

type Options = {
  list: boolean;
  bootstrapStudents: boolean;
  commit: boolean;
  user?: string;
  username?: string;
  studentId?: string;
  password?: string;
  generate: boolean;
};

function parseArgs(argv: string[]): Options {
  const options: Options = { list: false, bootstrapStudents: false, commit: false, generate: false };
  // 布林旗標不吞下一個 token；只有帶值的旗標會吃掉緊跟在後的參數。
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    switch (flag) {
      case "--list": options.list = true; break;
      case "--bootstrap-students": options.bootstrapStudents = true; break;
      case "--commit": options.commit = true; break;
      case "--generate": options.generate = true; break;
      case "--user": options.user = argv[++index]; break;
      case "--username": options.username = argv[++index]; break;
      case "--student-id": options.studentId = argv[++index]; break;
      case "--password": options.password = argv[++index]; break;
      default: throw new Error(`未知參數：${flag}`);
    }
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  process.env.PAPERGRADE_REPOSITORY = "postgres";

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    if (options.list) {
      const subjects = await listCredentialSubjects();
      const header = ["user_id", "name", "role", "login", "credential"].join("\t");
      console.log(header);
      for (const subject of subjects) {
        const login = subject.role === "student" ? (subject.studentId ?? "-") : (subject.username ?? "（未設定帳號）");
        console.log([subject.userId, subject.displayName, subject.role, login, subject.hasCredential ? "已設定" : "無"].join("\t"));
      }
      return;
    }

    if (options.bootstrapStudents) {
      const students = await pool.query<{ id: string; display_name: string; student_id: string | null }>(
        `SELECT u.id, u.display_name, u.student_id
         FROM app_users u
         LEFT JOIN user_credentials c ON c.user_id = u.id
         WHERE u.default_role = 'student' AND c.user_id IS NULL
         ORDER BY u.student_id`,
      );
      if (!students.rowCount) {
        console.log("所有學生都已有憑證，不需要批次產生初始密碼。");
        return;
      }
      const plan = students.rows.map((student) => ({
        userId: student.id,
        studentId: student.student_id ?? student.id,
        displayName: student.display_name,
        password: generateInitialPassword(),
      }));
      console.log(`將${options.commit ? "建立" : "（試算）建立"} ${plan.length} 位學生的初始密碼：`);
      for (const entry of plan) {
        console.log(`${entry.studentId}\t${entry.displayName}\t${entry.password}`);
      }
      if (!options.commit) {
        console.log("（dry-run）加上 --commit 才會寫入。初始密碼只會出現在這次輸出，請轉交學生後要求自行重設。");
        return;
      }
      for (const entry of plan) {
        await upsertCredential(entry.userId, entry.password);
      }
      console.log(`✓ 已寫入 ${plan.length} 筆學生憑證。`);
      return;
    }

    if (!options.user && !options.studentId) {
      throw new Error("用法：--list ｜ --bootstrap-students ｜ --user <id> [--username <name>] [--password <pw> | --generate] [--commit]");
    }

    const target = options.user
      ? await pool.query<{ id: string; display_name: string; default_role: string; username: string | null }>(
        "SELECT id, display_name, default_role, username FROM app_users WHERE id = $1", [options.user],
      )
      : await pool.query<{ id: string; display_name: string; default_role: string; username: string | null }>(
        "SELECT id, display_name, default_role, username FROM app_users WHERE student_id = $1", [options.studentId],
      );
    if (!target.rowCount) {
      throw new Error(`找不到使用者：${options.user ?? options.studentId}`);
    }
    const user = target.rows[0];

    const password = options.generate ? generateInitialPassword() : options.password;
    if (options.generate && !options.commit) {
      console.log(`（dry-run）將為 ${user.display_name}（${user.id}）設定初始密碼：${password}`);
      console.log("加上 --commit 才會寫入。");
      return;
    }
    if (!password && !options.username) {
      throw new Error("請給 --password <pw>、--generate，或只改 --username。");
    }

    console.log(`${options.commit ? "設定" : "（dry-run）設定"} ${user.display_name}（${user.id} · ${user.default_role}）`);
    if (options.username) {
      console.log(`  帳號：${user.username ?? "（未設定）"} → ${options.username.toLowerCase()}`);
    }
    if (password) {
      console.log(`  密碼：${options.generate ? `產生初始密碼 ${password}` : "使用 --password 指定的密碼"}`);
    }
    if (!options.commit) {
      console.log("加上 --commit 才會寫入。");
      return;
    }
    if (options.username) await setUsername(user.id, options.username);
    if (password) await upsertCredential(user.id, password);
    console.log("✓ 完成。");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
