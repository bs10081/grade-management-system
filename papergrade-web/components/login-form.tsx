"use client";

import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/client-api";

/**
 * 登入表單：只送帳號與密碼，成功後由伺服器決定導向位置。
 *
 * 走 `fetch` + JSON（同 origin 才有 `Origin` header 供 CSRF 檢查），
 * 不用 `<form action>`；限流訊息（429）直接顯示伺服器回傳的中文訊息。
 */
export function LoginForm({ returnTo }: { returnTo: string }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await apiFetch<{ redirect: string }>("/api/auth/local/login", {
        method: "POST",
        body: JSON.stringify({ identifier, password, returnTo }),
      });
      window.location.assign(data.redirect);
    } catch (reason) {
      setError((reason as Error).message);
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <form className="panel login-form" onSubmit={submit}>
      <p className="eyebrow">ACCOUNT</p>
      <label htmlFor="identifier">帳號／學號</label>
      <input
        id="identifier"
        name="identifier"
        value={identifier}
        onChange={(event) => setIdentifier(event.target.value)}
        autoComplete="username"
        inputMode="text"
        maxLength={64}
        required
        disabled={busy}
      />
      <label htmlFor="password">密碼</label>
      <input
        id="password"
        name="password"
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        autoComplete="current-password"
        maxLength={128}
        required
        disabled={busy}
      />
      {error ? <p className="notice danger" role="alert">{error}</p> : null}
      <button className="button primary full" type="submit" disabled={busy}>
        {busy ? "登入中…" : "登入"}
      </button>
      <p className="privacy-copy">
        密碼以 scrypt 加鹽雜湊後儲存；登入 session 為伺服器端 opaque token，
        有效期間由 `PAPERGRADE_SESSION_HOURS` 決定。忘記密碼請向課程管理人員重設。
      </p>
    </form>
  );
}
