import Link from "next/link";

export default function Navbar() {
  return (
    <nav className="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-[#050509]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold text-white">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-white">
            <span className="h-2.5 w-2.5 rounded-sm bg-black" />
          </span>
          RetailOne
        </Link>
        <div className="hidden items-center gap-7 text-sm text-zinc-400 md:flex">
          <Link href="#features" className="hover:text-white">Features</Link>
          <Link href="#how-it-works" className="hover:text-white">How it works</Link>
          <Link href="/stores" className="hover:text-white">Stores</Link>
          <Link href="/dashboard" className="hover:text-white">For managers</Link>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Link href="/sign-in" className="text-zinc-300 hover:text-white">Sign in</Link>
          <Link href="/sign-up" className="rounded-full bg-white px-4 py-2 font-medium text-black hover:bg-zinc-200">
            Get started
          </Link>
        </div>
      </div>
    </nav>
  );
}
