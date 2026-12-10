"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, User } from "@/lib/api";

export default function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"customer" | "seller">("customer");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api<{ user: User }>(
        mode === "sign-up" ? "/auth/register" : "/auth/login",
        {
          method: "POST",
          body: JSON.stringify({ email, password, ...(mode === "sign-up" ? { role } : {}) }),
        },
      );
      router.push(result.user.role === "seller" ? "/dashboard" : "/stores");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen px-6 py-16 flex items-center justify-center">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-zinc-900/70 p-8 shadow-2xl">
        <Link href="/" className="text-sm text-zinc-400 hover:text-white">← RetailOne</Link>
        <h1 className="mt-8 text-3xl font-semibold text-white">
          {mode === "sign-up" ? "Create your account" : "Welcome back"}
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          {mode === "sign-up" ? "Find products or manage your store." : "Sign in to continue."}
        </p>
        <form onSubmit={submit} className="mt-8 space-y-5">
          <label className="block text-sm text-zinc-300">
            Email
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 outline-none focus:border-white/40"
            />
          </label>
          <label className="block text-sm text-zinc-300">
            Password
            <input
              type="password"
              autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
              minLength={mode === "sign-up" ? 10 : undefined}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 outline-none focus:border-white/40"
            />
          </label>
          {mode === "sign-up" && (
            <label className="block text-sm text-zinc-300">
              I want to
              <select
                value={role}
                onChange={(event) => setRole(event.target.value as "customer" | "seller")}
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3"
              >
                <option value="customer">Shop and ask questions</option>
                <option value="seller">Manage a store</option>
              </select>
            </label>
          )}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-white px-4 py-3 font-medium text-black hover:bg-zinc-200 disabled:opacity-50"
          >
            {busy ? "Please wait..." : mode === "sign-up" ? "Create account" : "Sign in"}
          </button>
        </form>
        <p className="mt-6 text-center text-sm text-zinc-400">
          {mode === "sign-up" ? "Already have an account?" : "New to RetailOne?"}{" "}
          <Link
            href={mode === "sign-up" ? "/sign-in" : "/sign-up"}
            className="text-white underline underline-offset-4"
          >
            {mode === "sign-up" ? "Sign in" : "Create account"}
          </Link>
        </p>
      </div>
    </main>
  );
}
