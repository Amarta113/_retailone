"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, price, Product, Store, User } from "@/lib/api";

type Insights = {
  recentQuestions: number;
  topProducts: { productId: string; mentions: number }[];
};

type KnowledgeSource = {
  sourceId: string;
  title: string;
  fileName: string;
  version: number;
  visibility: "draft" | "public";
  chunkCount: number;
  updatedAt: string;
};

const emptyProduct = {
  productId: "",
  name: "",
  brand: "",
  category: "",
  subcategory: "",
  packSize: "",
  pricePkr: 0,
  discountPercent: 0,
  aisle: "",
  countryOfOrigin: "",
  storage: "",
  shelfLifeDays: 0,
  halal: false,
  vegetarian: false,
  stockQty: 0,
  stockStatus: "In Stock" as Product["stockStatus"],
  description: "",
  ingredients: "",
  tags: "",
};

export default function ManageStorePage({ slug }: { slug: string }) {
  const router = useRouter();
  const [store, setStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [draft, setDraft] = useState({ ...emptyProduct });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [knowledgeSources, setKnowledgeSources] = useState<KnowledgeSource[]>([]);
  const [knowledgeIndex, setKnowledgeIndex] = useState("missing");
  const [knowledgeTitle, setKnowledgeTitle] = useState("");
  const [knowledgeFile, setKnowledgeFile] = useState<File | null>(null);
  const [knowledgeFileKey, setKnowledgeFileKey] = useState(0);
  const [replacingSourceId, setReplacingSourceId] = useState<string | null>(null);
  const [previewSourceId, setPreviewSourceId] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const me = await api<{ user: User | null }>("/auth/me");
      if (!me.user) {
        router.push("/sign-in");
        return;
      }
      const storeResult = await api<{ store: Store }>("/stores/" + encodeURIComponent(slug));
      if (me.user.role !== "seller" || storeResult.store.ownerId !== me.user.id) {
        router.push("/dashboard");
        return;
      }
      setStore(storeResult.store);
      const [productResult, insightResult, knowledgeResult] = await Promise.all([
        api<{ products: Product[] }>("/stores/" + encodeURIComponent(slug) + "/products"),
        api<Insights>("/stores/" + encodeURIComponent(slug) + "/insights"),
        api<{ sources: KnowledgeSource[]; indexStatus: string }>(
          "/stores/" + encodeURIComponent(slug) + "/knowledge",
        ),
      ]);
      setProducts(productResult.products);
      setInsights(insightResult);
      setKnowledgeSources(knowledgeResult.sources);
      setKnowledgeIndex(knowledgeResult.indexStatus);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load store");
    } finally {
      setLoading(false);
    }
  }, [router, slug]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function edit(product: Product) {
    setEditingId(product.productId);
    setDraft({
      productId: product.productId,
      name: product.name,
      brand: product.brand,
      category: product.category,
      subcategory: product.subcategory,
      packSize: product.packSize,
      pricePkr: product.pricePkr,
      discountPercent: product.discountPercent,
      aisle: product.aisle,
      countryOfOrigin: product.countryOfOrigin,
      storage: product.storage,
      shelfLifeDays: product.shelfLifeDays,
      halal: product.halal,
      vegetarian: product.vegetarian,
      stockQty: product.stockQty,
      stockStatus: product.stockStatus,
      description: product.description,
      ingredients: product.ingredients,
      tags: product.tags,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const base = "/stores/" + encodeURIComponent(slug) + "/products";
      await api(base + (editingId ? "/" + encodeURIComponent(editingId) : ""), {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify(draft),
      });
      setDraft({ ...emptyProduct });
      setEditingId(null);
      setNotice("Product saved. Search indexing may take a moment.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save product");
    } finally {
      setBusy(false);
    }
  }

  async function removeProduct(productId: string) {
    if (!window.confirm("Delete this product?")) return;
    setError("");
    try {
      await api("/stores/" + encodeURIComponent(slug) + "/products/" + encodeURIComponent(productId), {
        method: "DELETE",
      });
      setNotice("Product deleted.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete product");
    }
  }

  async function importCsv(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await api<{ imported: number; inserted: number; updated: number }>(
        "/stores/" + encodeURIComponent(slug) + "/import",
        { method: "POST", body: form },
      );
      setNotice(result.imported + " products imported. Search indexing is running.");
      setFile(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV import failed");
    } finally {
      setBusy(false);
    }
  }

  function startReplacingKnowledge(source: KnowledgeSource) {
    setReplacingSourceId(source.sourceId);
    setKnowledgeTitle(source.title);
    setKnowledgeFile(null);
    setKnowledgeFileKey((current) => current + 1);
    document.getElementById("knowledge-form")?.scrollIntoView({ behavior: "smooth" });
  }

  function cancelReplacingKnowledge() {
    setReplacingSourceId(null);
    setKnowledgeTitle("");
    setKnowledgeFile(null);
    setKnowledgeFileKey((current) => current + 1);
  }

  async function saveKnowledge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!knowledgeFile || !knowledgeTitle.trim()) return;
    if (knowledgeFile.size > 32 * 1024) {
      setError("Policy files must be 32 KB or smaller.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("title", knowledgeTitle.trim());
      form.append("file", knowledgeFile);
      const base = "/stores/" + encodeURIComponent(slug) + "/knowledge";
      await api(base + (replacingSourceId ? "/" + encodeURIComponent(replacingSourceId) : ""), {
        method: replacingSourceId ? "PUT" : "POST",
        body: form,
      });
      setNotice(replacingSourceId
        ? "Document replaced. Its visibility was preserved."
        : "Document uploaded as a draft. Preview it, then select Publish.");
      cancelReplacingKnowledge();
      setPreviewSourceId(null);
      setPreviewText("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save document");
    } finally {
      setBusy(false);
    }
  }

  async function previewKnowledge(source: KnowledgeSource) {
    if (previewSourceId === source.sourceId) {
      setPreviewSourceId(null);
      setPreviewText("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ text: string }>(
        "/stores/" + encodeURIComponent(slug) + "/knowledge/" + encodeURIComponent(source.sourceId),
      );
      setPreviewSourceId(source.sourceId);
      setPreviewText(result.text);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not preview document");
    } finally {
      setBusy(false);
    }
  }

  async function changeKnowledgeVisibility(source: KnowledgeSource) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const visibility = source.visibility === "public" ? "draft" : "public";
      await api(
        "/stores/" + encodeURIComponent(slug) + "/knowledge/" +
        encodeURIComponent(source.sourceId) + "/visibility",
        { method: "PATCH", body: JSON.stringify({ visibility }) },
      );
      setNotice(visibility === "public" ? "Document published for shoppers." : "Document made private.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change visibility");
    } finally {
      setBusy(false);
    }
  }

  async function removeKnowledge(source: KnowledgeSource) {
    if (!window.confirm("Delete this document and all its knowledge chunks?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(
        "/stores/" + encodeURIComponent(slug) + "/knowledge/" + encodeURIComponent(source.sourceId),
        { method: "DELETE" },
      );
      if (replacingSourceId === source.sourceId) cancelReplacingKnowledge();
      if (previewSourceId === source.sourceId) {
        setPreviewSourceId(null);
        setPreviewText("");
      }
      setNotice("Document deleted.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete document");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-7xl px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link href="/dashboard" className="text-sm text-zinc-400 hover:text-white">← Dashboard</Link>
          <h1 className="mt-2 text-3xl font-semibold">{store?.name || "Manage store"}</h1>
        </div>
        <Link href={"/stores/" + slug} className="rounded-xl border border-white/15 px-4 py-2 text-sm hover:border-white/40">
          Open shopper view
        </Link>
      </header>
      {loading && <p className="mt-8 text-zinc-400">Loading store...</p>}
      {error && <p role="alert" className="mt-6 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="mt-6 text-sm text-emerald-400">{notice}</p>}

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-6">
          <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
            <h2 className="text-xl font-medium">{editingId ? "Edit product" : "Add product"}</h2>
            <form onSubmit={saveProduct} className="mt-6 grid gap-4 sm:grid-cols-2">
              {([
                ["productId", "Product ID"], ["name", "Name"], ["brand", "Brand"],
                ["category", "Category"], ["subcategory", "Subcategory"], ["packSize", "Pack size"],
                ["aisle", "Aisle"], ["countryOfOrigin", "Country of origin"],
                ["storage", "Storage"], ["ingredients", "Ingredients"], ["tags", "Tags"],
              ] as const).map(([key, label]) => (
                <label key={key} className="block text-sm text-zinc-300">
                  {label}
                  <input value={draft[key]} required={key === "name" || key === "category"}
                    disabled={key === "productId" && !!editingId}
                    onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                    className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 outline-none focus:border-white/40" />
                </label>
              ))}
              {([
                ["pricePkr", "Price (PKR)"], ["discountPercent", "Discount %"],
                ["stockQty", "Stock quantity"], ["shelfLifeDays", "Shelf life (days)"],
              ] as const).map(([key, label]) => (
                <label key={key} className="block text-sm text-zinc-300">
                  {label}
                  <input type="number" min={0} max={key === "discountPercent" ? 100 : undefined}
                    value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })}
                    className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 outline-none focus:border-white/40" />
                </label>
              ))}
              <label className="block text-sm text-zinc-300">
                Availability
                <select value={draft.stockStatus}
                  onChange={(event) => setDraft({ ...draft, stockStatus: event.target.value as Product["stockStatus"] })}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2">
                  <option>In Stock</option>
                  <option>Low Stock</option>
                  <option>Out of Stock</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={draft.halal}
                  onChange={(event) => setDraft({ ...draft, halal: event.target.checked })} /> Halal
              </label>
              <label className="flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={draft.vegetarian}
                  onChange={(event) => setDraft({ ...draft, vegetarian: event.target.checked })} /> Vegetarian
              </label>
              <label className="block text-sm text-zinc-300 sm:col-span-2">
                Description
                <textarea value={draft.description}
                  onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 outline-none focus:border-white/40" />
              </label>
              <div className="flex flex-wrap gap-3 sm:col-span-2">
                <button disabled={busy} className="rounded-xl bg-white px-5 py-3 text-sm font-medium text-black disabled:opacity-50">
                  {busy ? "Saving..." : editingId ? "Save changes" : "Add product"}
                </button>
                {editingId && (
                  <button type="button" onClick={() => { setEditingId(null); setDraft({ ...emptyProduct }); }}
                    className="rounded-xl border border-white/15 px-5 py-3 text-sm">Cancel</button>
                )}
              </div>
            </form>
          </section>
          <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
            <h2 className="text-xl font-medium">Import products</h2>
            <p className="mt-2 text-sm text-zinc-400">Upload a CSV with product_id, name, category, price_pkr, and stock_qty. Existing IDs are updated.</p>
            <form onSubmit={importCsv} className="mt-5 space-y-4">
              <input type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] || null)}
                className="block w-full text-sm text-zinc-300" />
              <button disabled={!file || busy} className="rounded-xl border border-white/20 px-5 py-3 text-sm disabled:opacity-50">
                Upload CSV
              </button>
            </form>
          </section>
          <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
            <h2 className="text-xl font-medium">Store policies and FAQs</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Upload a UTF-8 .txt or .md file, up to 32 KB. New documents are private drafts until you publish them.
              Keep changing prices and stock in the product catalog.
            </p>
            <p className="mt-2 text-xs text-zinc-500">Knowledge index: {knowledgeIndex}</p>
            <form id="knowledge-form" onSubmit={saveKnowledge} className="mt-5 space-y-4">
              <label className="block text-sm text-zinc-300">
                Document title
                <input value={knowledgeTitle} required minLength={2} maxLength={120}
                  onChange={(event) => setKnowledgeTitle(event.target.value)}
                  placeholder="Returns policy"
                  className="mt-2 w-full rounded-xl border border-white/10 bg-zinc-950 px-3 py-2 outline-none focus:border-white/40" />
              </label>
              <label className="block text-sm text-zinc-300">
                {replacingSourceId ? "Replacement file" : "Policy or FAQ file"}
                <input key={knowledgeFileKey} type="file" required accept=".txt,.md,text/plain,text/markdown"
                  onChange={(event) => setKnowledgeFile(event.target.files?.[0] || null)}
                  className="mt-2 block w-full text-sm text-zinc-300" />
              </label>
              <div className="flex flex-wrap gap-3">
                <button disabled={!knowledgeFile || busy}
                  className="rounded-xl border border-white/20 px-5 py-3 text-sm disabled:opacity-50">
                  {busy ? "Working..." : replacingSourceId ? "Replace document" : "Upload draft"}
                </button>
                {replacingSourceId && (
                  <button type="button" onClick={cancelReplacingKnowledge}
                    className="rounded-xl border border-white/15 px-5 py-3 text-sm">Cancel</button>
                )}
              </div>
            </form>
            <div className="mt-6 space-y-3">
              {knowledgeSources.length === 0 && (
                <p className="text-sm text-zinc-400">No policy documents yet.</p>
              )}
              {knowledgeSources.map((source) => (
                <div key={source.sourceId} className="rounded-xl border border-white/10 bg-zinc-950 p-4">
                  <p className="font-medium">{source.title}</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    {source.fileName} · version {source.version} · {source.chunkCount} chunks
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    {source.visibility === "public" ? "Public" : "Private draft"} · Updated {new Date(source.updatedAt).toLocaleString()}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-4 text-sm">
                    <button type="button" disabled={busy} onClick={() => void previewKnowledge(source)}
                      className="text-zinc-300 hover:text-white disabled:opacity-50">
                      {previewSourceId === source.sourceId ? "Hide preview" : "Preview"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => void changeKnowledgeVisibility(source)}
                      className="text-emerald-300 hover:text-emerald-200 disabled:opacity-50">
                      {source.visibility === "public" ? "Make private" : "Publish"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => startReplacingKnowledge(source)}
                      className="text-zinc-300 hover:text-white disabled:opacity-50">Replace</button>
                    <button type="button" disabled={busy} onClick={() => void removeKnowledge(source)}
                      className="text-red-300 hover:text-red-200 disabled:opacity-50">Delete</button>
                  </div>
                  {previewSourceId === source.sourceId && (
                    <pre className="mt-4 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-zinc-900 p-3 text-xs text-zinc-300">
                      {previewText}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>
          <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
            <h2 className="text-xl font-medium">Customer demand</h2>
            <p className="mt-3 text-sm text-zinc-400">{insights?.recentQuestions || 0} recent questions recorded</p>
            {insights?.topProducts.map((item) => (
              <p key={item.productId} className="mt-2 text-sm text-zinc-300">
                {item.productId}: mentioned in {item.mentions} questions
              </p>
            ))}
          </section>
        </div>

        <section className="rounded-2xl border border-white/10 bg-zinc-900/60 p-6">
          <h2 className="text-xl font-medium">Products <span className="text-zinc-500">({products.length})</span></h2>
          {products.length === 0 && !loading && (
            <p className="mt-6 text-sm text-zinc-400">No products yet. Add one or upload the sample CSV.</p>
          )}
          <div className="mt-6 max-h-[900px] space-y-3 overflow-y-auto pr-1">
            {products.map((product) => (
              <div key={product.productId} className="rounded-xl border border-white/10 bg-zinc-950 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{product.name}</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      {product.productId} · {product.category} · Aisle {product.aisle || "unknown"}
                    </p>
                    <p className="mt-2 text-sm text-emerald-400">{price(product.salePricePkr)}</p>
                    <p className="mt-1 text-xs text-zinc-400">{product.stockStatus} · {product.stockQty} recorded</p>
                  </div>
                  <div className="flex gap-3 text-sm">
                    <button onClick={() => edit(product)} className="text-zinc-300 hover:text-white">Edit</button>
                    <button onClick={() => void removeProduct(product.productId)} className="text-red-300 hover:text-red-200">Delete</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
