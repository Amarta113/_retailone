import { BarChart3, Boxes, MessageCircleMore, Search, ShieldCheck, Zap } from "lucide-react";

const features = [
  {
    icon: MessageCircleMore,
    title: "Product answers",
    description: "Ask about products, prices, ingredients, and availability in English, Urdu, or Roman Urdu.",
  },
  {
    icon: Search,
    title: "Natural search",
    description: "Describe what you need in your own words and see matching products from one selected store.",
  },
  {
    icon: Boxes,
    title: "Store-managed stock",
    description: "Managers update product quantities and availability. Answers use the latest saved records.",
  },
  {
    icon: BarChart3,
    title: "Demand signals",
    description: "Managers can see which products appeared most often in recent customer questions.",
  },
  {
    icon: Zap,
    title: "CSV catalog import",
    description: "Upload an existing product CSV to add or update many products at once.",
  },
  {
    icon: ShieldCheck,
    title: "Store permissions",
    description: "Customer accounts can ask questions; seller accounts manage only their own stores.",
  },
];

export default function Features() {
  return (
    <section id="features" className="relative overflow-hidden px-6 py-20 md:py-32">
      <div className="mx-auto mb-16 max-w-4xl text-center">
        <span className="inline-flex rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300">
          Features
        </span>
        <h2 className="mt-6 text-4xl font-medium tracking-tight text-white md:text-5xl">
          Everything you need to find the right product.
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-zinc-400">
          Browse a store, ask a question, and get answers from its recorded catalog.
        </p>
      </div>
      <div className="mx-auto grid max-w-6xl gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {features.map(({ icon: Icon, title, description }) => (
          <div key={title} className="rounded-2xl border border-white/10 bg-[#0a0a0e] p-7 transition hover:border-white/25">
            <div className="mb-5 flex h-10 w-10 items-center justify-center rounded-full bg-white/5">
              <Icon className="h-5 w-5 text-zinc-300" strokeWidth={1.75} />
            </div>
            <h3 className="font-medium text-white">{title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">{description}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
