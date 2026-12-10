"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, Store, User } from "@/lib/api";

export default function StoresPage() {
  const router = useRouter();
  const [stores, setStores] = useState<Store[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const me = await api<{ user: User | null }>("/auth/me");
        if (!me.user) {
          router.push("/sign-in");
          return;
        }
        setUser(me.user);
        const result = await api<{ stores: Store[] }>("/stores");
        setStores(result.stores);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load stores");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [router]);

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="text-xl font-semibold">RetailOne</Link>
        <div className="flex items-center gap-5 text-sm text-zinc-400">
          {user?.role === "seller" && <Link href="/dashboard" className="hover:text-white">Dashboard</Link>}
          <span>{user?.email}</span>
          <button onClick={logout} className="hover:text-white">Sign out</button>
        </div>
      </header>
      <div className="mt-16">
        <p className="text-sm uppercase tracking-[0.2em] text-emerald-400">Choose your store</p>
        <h1 className="mt-3 text-4xl font-semibold">Where are you shopping?</h1>
        <p className="mt-3 text-zinc-400">Answers use products from the store you select.</p>
      </div>
      {loading && <p className="mt-10 text-zinc-400">Loading stores...</p>}
      {error && <p role="alert" className="mt-10 text-red-300">{error}</p>}
      {!loading && !error && stores.length === 0 && (
        <div className="mt-10 rounded-2xl border border-white/10 p-8 text-zinc-400">
          No stores are available yet. A store manager can create one and upload the product CSV.
        </div>
      )}
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stores.map((store) => (
          <Link
            key={store.id}
            href={"/stores/" + store.slug}
            className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6 transition hover:border-white/30 hover:bg-zinc-900"
          >
            <h2 className="text-xl font-medium text-white">{store.name}</h2>
            <p className="mt-2 text-sm text-zinc-400">{store.description || "Browse products and ask the assistant."}</p>
            <span className="mt-8 inline-block text-sm text-emerald-400">Open store →</span>
          </Link>
        ))}
      </div>
    </main>
  );
}
