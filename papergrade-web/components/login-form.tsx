"use client";

import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/client-api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BrandButton } from "@/components/brand-button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
    <form className="grid content-center gap-3 rounded-xl border border-border bg-card p-7 shadow-sm" onSubmit={submit}>
      <p className="eyebrow">ACCOUNT</p>
      <Field>
        <FieldLabel htmlFor="identifier">帳號／學號</FieldLabel>
        <Input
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
      </Field>
      <Field>
        <FieldLabel htmlFor="password">密碼</FieldLabel>
        <Input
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
      </Field>
      {error ? (
        <Alert variant="error" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <BrandButton loading={busy} size="lg" type="submit" className="w-full">
        {busy ? "登入中…" : "登入"}
      </BrandButton>
      <FieldDescription className="leading-[1.7]">
        密碼以 scrypt 加鹽雜湊後儲存；登入 session 為伺服器端 opaque token，
        有效期間由 `PAPERGRADE_SESSION_HOURS` 決定。忘記密碼請向課程管理人員重設。
      </FieldDescription>
    </form>
  );
}
