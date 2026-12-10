"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, Store, User } from "@/lib/api";

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const me = await api<{ user: User | null }>("/auth/me");
      if (!me.user) {
        router.push("/sign-in");
        return;
      }
      if (me.user.role !== "seller") {
        router.push("/stores");
        return;
      }
      setUser(me.user);
      const result = await api<{ stores: Store[] }>("/stores");
      setStores(result.stores.filter((store) => store.ownerId === me.user?.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load dashboard");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function createStore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ store: Store }>("/stores", {
        method: "POST",
        body: JSON.stringify({ name, description }),
      });
      router.push("/dashboard/stores/" + result.store.slug);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create store");
      setBusy(false);
    }
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="text-xl font-semibold">RetailOne</Link>
        <div className="flex items-center gap-5 text-sm text-zinc-400">
          <Link href="/stores" className="hover:text-white">Browse stores</Link>
          <span>{user?.email}</span>
          <button onClick={logout} className="hover:text-white">Sign out</button>
        </div>
      </header>
      <div className="mt-16">
        <p className="text-sm uppercase tracking-[0.2em] text-emerald-400">Manager dashboard</p>
        <h1 className="mt-3 text-4xl font-semibold">Your stores</h1>
        <p className="mt-3 text-zinc-400">Manage products, upload a catalog, and review questions.</p>
      </div>
      {loading && <p className="mt-8 text-zinc-400">Loading...</p>}
      {error && <p role="alert" className="mt-8 text-red-300">{error}</p>}
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
          <h2 className="text-xl font-medium">Create a store</h2>
          <form onSubmit={createStore} className="mt-6 space-y-4">
            <label className="block text-sm text-zinc-300">
              Store name
              <input required minLength={2} maxLength={100} value={name}
                onChange={(event) => setName(event.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 outline-none focus:border-white/40" />
            </label>
            <label className="block text-sm text-zinc-300">
              Description
              <textarea maxLength={500} value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 outline-none focus:border-white/40" />
            </label>
            <button disabled={busy} className="rounded-xl bg-white px-5 py-3 text-sm font-medium text-black disabled:opacity-50">
              {busy ? "Creating..." : "Create store"}
            </button>
          </form>
        </section>
        <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
          <h2 className="text-xl font-medium">Your stores</h2>
          {!loading && stores.length === 0 && <p className="mt-6 text-sm text-zinc-400">No stores yet. Create your first store here.</p>}
          <div className="mt-6 space-y-3">
            {stores.map((store) => (
              <Link key={store.id} href={"/dashboard/stores/" + store.slug}
                className="block rounded-xl border border-white/10 p-4 hover:border-white/30">
                <span className="font-medium">{store.name}</span>
                <span className="float-right text-sm text-emerald-400">Manage →</span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
