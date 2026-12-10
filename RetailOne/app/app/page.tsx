import Hero from "@/components/ui/landing/hero";
import Features from "@/components/ui/landing/hero/features";
import Navbar from "@/components/ui/landing/Navbar";

export default function Home() {
  return (
    <main className="relative z-10 flex w-full flex-col">
      <Navbar />
      <Hero />
      <Features />
      <section id="how-it-works" className="mx-auto w-full max-w-6xl px-6 pb-28">
        <h2 className="text-center text-3xl font-medium text-white md:text-4xl">How it works</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {[
            ["1", "Choose a store", "Answers stay within the store you select."],
            ["2", "Ask or speak", "Use text or your microphone in English, Urdu, or Roman Urdu."],
            ["3", "Get product facts", "See recorded prices, stock, ingredients, and aisles."],
          ].map(([number, title, description]) => (
            <div key={number} className="rounded-2xl border border-white/10 bg-zinc-900/40 p-6">
              <span className="text-sm text-emerald-400">{number}</span>
              <h3 className="mt-4 text-lg font-medium text-white">{title}</h3>
              <p className="mt-2 text-sm text-zinc-400">{description}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
