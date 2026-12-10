import Link from "next/link";
import { ArrowRight, Bot, Send, Sparkles } from "lucide-react";

export default function Hero() {
  return (
    <section className="relative overflow-hidden px-6 pb-24 pt-36 md:pt-48">
      <div className="pointer-events-none absolute left-1/2 top-24 h-96 w-96 -translate-x-1/2 rounded-full bg-indigo-600/10 blur-[100px]" />
      <div className="relative z-10 mx-auto max-w-4xl text-center">
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Your local store, easier to explore
        </div>
        <h1 className="text-5xl font-medium tracking-tight text-white md:text-7xl">
          Your store, <span className="text-zinc-500">smarter.</span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-zinc-400 md:text-lg">
          Ask what is in stock, compare prices, and find the right aisle. RetailOne helps shoppers
          get answers from the products their chosen store has recorded.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <Link href="/sign-up" className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-7 text-sm font-medium text-black hover:bg-zinc-200">
            Start for free <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href="/stores" className="inline-flex h-11 items-center rounded-full border border-white/15 px-7 text-sm text-zinc-200 hover:border-white/40">
            Browse stores
          </Link>
        </div>
      </div>

      <div className="relative z-10 mx-auto mt-20 max-w-3xl rounded-3xl border border-white/10 bg-[#0a0a0e] p-2 shadow-2xl">
        <div className="overflow-hidden rounded-2xl border border-white/5">
          <div className="flex h-14 items-center justify-between border-b border-white/10 bg-zinc-900/50 px-6">
            <span className="flex items-center gap-2 text-sm text-zinc-200">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> Store assistant
            </span>
            <span className="flex items-center gap-2 text-xs text-zinc-500">
              <Sparkles className="h-4 w-4" /> Product answers
            </span>
          </div>
          <div className="space-y-5 p-6 md:p-8">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Bot className="h-5 w-5" />
              </div>
              <p className="max-w-md rounded-2xl rounded-tl-sm bg-zinc-900 px-4 py-3 text-sm text-zinc-200">
                Hi! Ask me about products in your selected store.
              </p>
            </div>
            <div className="flex justify-end">
              <p className="max-w-md rounded-2xl rounded-tr-sm bg-white px-4 py-3 text-sm text-black">
                Do you have cooking oil? What does it cost?
              </p>
            </div>
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10">
                <Bot className="h-5 w-5" />
              </div>
              <p className="max-w-md rounded-2xl rounded-tl-sm bg-zinc-900 px-4 py-3 text-sm text-zinc-200">
                I can check this store&apos;s recorded products and show the price, stock, and aisle.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-white/10 bg-zinc-900/50 p-4">
            <span className="flex-1 rounded-full border border-white/10 bg-zinc-950 px-4 py-3 text-sm text-zinc-500">
              Sign in to ask about products...
            </span>
            <Link href="/sign-up" aria-label="Create an account to ask a question"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black">
              <Send className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
