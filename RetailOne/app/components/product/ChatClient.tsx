"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Send, Volume2, VolumeX } from "lucide-react";
import { api, price, Product, RetrievalToolName, SourceCard, Store, User, VoiceLanguageChoice } from "@/lib/api";
import AnswerText from "./AnswerText";
import VoiceControls from "./VoiceControls";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  products?: Product[];
  sources?: SourceCard[];
  tools?: RetrievalToolName[];
  languageChoice?: VoiceLanguageChoice;
};

const toolLabels: Record<RetrievalToolName, string> = {
  search_products: "Catalog search",
  get_product_availability: "Current price and stock",
  search_store_knowledge: "Store policies",
};

function stockBadgeClass(status: string) {
  if (status === "In Stock") return "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300";
  if (status === "Low Stock") return "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300";
  if (status === "Out of Stock") return "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300";
  return "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200";
}

function StockBadge({ status }: { status: string }) {
  return <span className={"rounded-full px-2 py-0.5 text-[11px] font-medium " + stockBadgeClass(status)}>{status}</span>;
}

function PriceDisplay({ regular, sale }: { regular: number; sale: number }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2" dir="ltr">
      <span className="font-semibold text-emerald-700 dark:text-emerald-300">{price(sale)}</span>
      {sale < regular && <del className="text-xs text-zinc-500 dark:text-zinc-400" title="Regular price">{price(regular)}</del>}
    </span>
  );
}

function updatedLabel(value: string | null) {
  if (!value) return "Update time unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Update time unavailable";
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(date);
  return "Updated " + day + ", " + time;
}

export default function ChatClient({ slug }: { slug: string }) {
  const router = useRouter();
  const [store, setStore] = useState<Store | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const me = await api<{ user: User | null }>("/auth/me");
        if (!me.user) {
          router.push("/sign-in");
          return;
        }
        setUser(me.user);
        const result = await api<{ store: Store }>("/stores/" + encodeURIComponent(slug));
        setStore(result.store);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load store");
      }
    }
    void load();
    return () => {
      window.speechSynthesis?.cancel();
    };
  }, [router, slug]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function speak(text: string, choice?: VoiceLanguageChoice, signal?: AbortSignal): Promise<boolean> {
    if (!voiceEnabled || !("speechSynthesis" in window) || !text.trim() || signal?.aborted) {
      return Promise.resolve(false);
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const urdu = choice === "urdu" || (!choice && /[\u0600-\u06FF]/.test(text));
    if (urdu) {
      const voice = voices.find((item) => /^ur(?:-|$)/i.test(item.lang));
      if (!voice) return Promise.resolve(false);
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      const voice = voices.find((item) => /^en-PK$/i.test(item.lang)) ||
        voices.find((item) => /^en(?:-|$)/i.test(item.lang));
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang || "en-US";
    }
    utterance.rate = 1;
    return new Promise((resolve) => {
      let finished = false;
      const finish = (spoken: boolean) => {
        if (finished) return;
        finished = true;
        signal?.removeEventListener("abort", cancel);
        resolve(spoken);
      };
      const cancel = () => {
        window.speechSynthesis.cancel();
        finish(false);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    });
  }

  function selectedLanguage(): VoiceLanguageChoice {
    const choice = document.getElementById("voice-language") as HTMLSelectElement | null;
    return choice?.value === "urdu" || choice?.value === "roman-urdu" ? choice.value : "english";
  }

  async function sendQuestion(value: string, voiceLanguageChoice?: VoiceLanguageChoice, signal?: AbortSignal): Promise<string | null> {
    const trimmed = value.trim();
    if (!trimmed || busy || signal?.aborted) return null;
    setError("");
    setQuestion("");
    setBusy(true);
    const history = messages.map(({ role, content }) => ({ role, content })).slice(-6);
    const languageChoice = voiceLanguageChoice || selectedLanguage();
    const assistantId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: "user", content: trimmed, languageChoice },
      { id: assistantId, role: "assistant", content: "", languageChoice },
    ]);

    let answer = "";
    try {
      const response = await fetch("/api/v1/stores/" + encodeURIComponent(slug) + "/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed, history, languageChoice }),
        signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not ask the assistant");
      }
      if (!response.body) throw new Error("Streaming is unavailable in this browser");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";
      const handle = (block: string) => {
        const event = block.split("\n").find((line) => line.startsWith("event: "))?.slice(7);
        const dataLine = block.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
        if (!dataLine) return;
        const data = JSON.parse(dataLine);
        if (event === "products") {
          setMessages((current) => current.map((message) =>
            message.id === assistantId ? { ...message, products: data.products } : message,
          ));
        }
        if (event === "tool" && data.name in toolLabels) {
          setMessages((current) => current.map((message) =>
            message.id === assistantId
              ? { ...message, tools: [...(message.tools || []), data.name as RetrievalToolName] }
              : message,
          ));
        }
        if (event === "sources") {
          setMessages((current) => current.map((message) =>
            message.id === assistantId ? { ...message, sources: data.sources as SourceCard[] } : message,
          ));
        }
        if (event === "token") {
          answer += data.token;
          setMessages((current) => current.map((message) =>
            message.id === assistantId ? { ...message, content: answer } : message,
          ));
        }
        if (event === "error") streamError = data.error;
      };
      while (true) {
        const { done, value: chunk } = await reader.read();
        buffer += decoder.decode(chunk || new Uint8Array(), { stream: !done });
        let index = buffer.indexOf("\n\n");
        while (index >= 0) {
          handle(buffer.slice(0, index));
          buffer = buffer.slice(index + 2);
          index = buffer.indexOf("\n\n");
        }
        if (done) break;
      }
      if (streamError) throw new Error(streamError);
      if (!answer) throw new Error("The assistant returned no answer");
      return answer;
    } catch (cause) {
      if (signal?.aborted) {
        setMessages((current) => current.map((item) =>
          item.id === assistantId ? { ...item, content: "Voice question canceled." } : item,
        ));
        return null;
      }
      const message = cause instanceof Error ? cause.message : "Could not ask the assistant";
      setError(message);
      setMessages((current) => current.map((item) =>
        item.id === assistantId && !item.content ? { ...item, content: "I could not answer that right now." } : item,
      ));
      return null;
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendQuestion(question);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full min-w-0 max-w-6xl flex-col bg-white px-4 py-6 text-zinc-950 dark:bg-[#050509] dark:text-zinc-100 sm:px-6">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-5 dark:border-white/10">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Link href="/stores" className="text-sm text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white">← All stores</Link>
          <h1 className="mt-2 text-2xl font-semibold">{store?.name || "Store assistant"}</h1>
          {store?.description && <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{store.description}</p>}
        </div>
        <div className="min-w-0 text-right text-xs text-zinc-500 [overflow-wrap:anywhere]">
          <p>{user?.email}</p>
          <p>Answers use this store&apos;s catalog and published policies</p>
        </div>
      </header>

      <section aria-label="Conversation" className="w-full min-w-0 flex-1 space-y-5 overflow-y-auto py-8">
        {messages.length === 0 && (
          <div className="mx-auto max-w-xl py-16 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-2xl">✦</div>
            <h2 className="mt-6 text-3xl font-semibold">What are you looking for?</h2>
            <p className="mt-3 text-zinc-600 dark:text-zinc-400">
              Ask about products, prices, stock, or published store policies in English, Urdu, or Roman Urdu.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              {["Do you have cooking oil?", "What is your return policy?", "Doodh kitne ka hai?"].map((sample) => (
                <button key={sample} onClick={() => void sendQuestion(sample)}
                  className="rounded-full border border-zinc-300 px-4 py-2 text-sm text-zinc-700 hover:border-zinc-500 dark:border-white/15 dark:text-zinc-300 dark:hover:border-white/40">
                  {sample}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={"flex w-full min-w-0 " + (message.role === "user" ? "justify-end" : "justify-start")}>
            <div className={message.role === "user"
              ? "min-w-0 max-w-[90%] rounded-2xl rounded-tr-sm bg-zinc-900 px-4 py-3 text-white [overflow-wrap:anywhere] dark:bg-white dark:text-zinc-950 sm:max-w-[75%] sm:px-5"
              : "min-w-0 max-w-[90%] rounded-2xl rounded-tl-sm border border-zinc-200 bg-zinc-50 px-4 py-3 text-zinc-900 [overflow-wrap:anywhere] dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100 sm:max-w-[85%] sm:px-5"}>
              {message.role === "assistant"
                ? message.content
                  ? <AnswerText text={message.content} languageChoice={message.languageChoice || "english"} />
                  : <p className="text-sm text-zinc-500">{busy ? "Thinking..." : ""}</p>
                : <p dir="auto" className="whitespace-pre-wrap text-start text-sm leading-relaxed [overflow-wrap:anywhere]">{message.content}</p>}
              {message.role === "assistant" && message.content && (
                <button onClick={() => void speak(message.content, message.languageChoice)} title="Read answer aloud"
                  className="mt-3 text-xs text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white">
                  <Volume2 className="inline h-4 w-4" /> Listen
                </button>
              )}
              {!!message.tools?.length && (
                <p className="mt-2 text-[11px] leading-snug text-zinc-500 dark:text-zinc-500">
                  Checked: {message.tools.map((name) => toolLabels[name]).join(" · ")}
                </p>
              )}
              {!!message.sources?.length && (
                <div className="mt-4 min-w-0 space-y-2" aria-label="Answer sources" dir="ltr">
                  <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Sources</p>
                  {message.sources.map((source) => (
                    <div key={source.type + source.id} className="min-w-0 rounded-xl border border-zinc-200 bg-white p-3 [overflow-wrap:anywhere] dark:border-white/10 dark:bg-zinc-950">
                      <p dir="auto" className="text-sm font-medium text-zinc-950 dark:text-white">{source.title}</p>
                      {source.type === "product" ? (
                        <>
                          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">SKU {source.id}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                            <PriceDisplay regular={source.pricePkr} sale={source.salePricePkr} />
                            <StockBadge status={source.stockStatus} />
                            <span className="text-zinc-600 dark:text-zinc-400">{source.stockQty} in stock</span>
                          </div>
                        </>
                      ) : (
                        <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">Policy · Version {source.version}</p>
                      )}
                      <p className="mt-2 text-xs text-zinc-500">{updatedLabel(source.updatedAt)}</p>
                    </div>
                  ))}
                </div>
              )}
              {!!message.products?.length && (
                <div className="mt-4 grid min-w-0 gap-2 sm:grid-cols-2" dir="ltr">
                  {message.products.map((product) => (
                    <div key={product.productId} className="min-w-0 rounded-xl border border-zinc-200 bg-white p-3 [overflow-wrap:anywhere] dark:border-white/10 dark:bg-zinc-950">
                      <p dir="auto" className="text-sm font-medium text-zinc-950 dark:text-white">{product.name}</p>
                      <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{product.brand} · {product.packSize}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
                        <PriceDisplay regular={product.pricePkr} sale={product.salePricePkr} />
                        <StockBadge status={product.stockStatus} />
                        <span className="text-zinc-600 dark:text-zinc-400">{product.stockQty} in stock</span>
                      </div>
                      <p className="mt-2 text-xs text-zinc-500">Aisle {product.aisle || "unknown"}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={listEndRef} />
      </section>

      {error && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="sticky bottom-0 min-w-0 border-t border-zinc-200 bg-white py-4 dark:border-white/10 dark:bg-[#050509]">
        <form onSubmit={submit} className="flex min-w-0 items-center gap-2 rounded-2xl border border-zinc-300 bg-zinc-50 p-2 dark:border-white/15 dark:bg-zinc-900">
          <input
            aria-label="Ask a question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask about a product or store policy..."
            maxLength={1000}
            className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-zinc-950 outline-none placeholder:text-zinc-500 dark:text-zinc-100"
          />
          <button type="button" onClick={() => setVoiceEnabled(!voiceEnabled)}
            title={voiceEnabled ? "Mute spoken answers" : "Enable spoken answers"}
            className="shrink-0 rounded-xl p-2 text-zinc-600 hover:bg-zinc-200 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white">
            {voiceEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
          </button>
          <button type="submit" disabled={busy || !question.trim()}
            title="Send question" className="shrink-0 rounded-xl bg-zinc-900 p-2 text-white disabled:opacity-50 dark:bg-white dark:text-black">
            <Send className="h-5 w-5" />
          </button>
        </form>
        <VoiceControls busy={busy}
          onSend={(text, choice, signal) => sendQuestion(text, choice, signal)}
          onSpeak={(text, choice, signal) => speak(text, choice, signal)} />
        <p className="mt-2 text-center text-xs text-zinc-500">
          The Voice language menu also sets the language of typed answers.
        </p>
        <p className="mt-2 text-center text-xs text-zinc-600 dark:text-zinc-500">
          Stock and prices reflect the store&apos;s last update. Confirm availability before visiting.
        </p>
      </div>
    </main>
  );
}
