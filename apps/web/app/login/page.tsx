"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "signUp") setMode("signUp");
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    if (mode === "signIn") {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      setLoading(false);
      if (error) {
        setError(error.message);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } else {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      setLoading(false);
      if (error) {
        setError(error.message);
        return;
      }
      setInfo("Check your email to confirm your account, then sign in.");
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link href="/" className="mb-8">
        <Logo />
      </Link>
      <div className="relative w-full max-w-sm">
        <div className="absolute -inset-4 rounded-[1.75rem] bg-gradient-to-br from-emerald-400/15 via-cyan-400/10 to-transparent blur-2xl" />
      <div className="relative w-full rounded-xl border border-white/10 bg-white/5 p-8">
        <h1 className="mb-1 font-display text-2xl font-semibold">{mode === "signIn" ? "Welcome back" : "Create your account"}</h1>
        <p className="mb-6 text-sm text-white/55">
          {mode === "signIn" ? "Sign in to your leagues." : "Free. Connect your Sleeper league in the next step."}
        </p>

        <div className="mb-6 flex rounded-lg bg-white/5 p-1 text-sm">
          <button
            className={`flex-1 rounded-md py-1.5 ${
              mode === "signIn" ? "bg-white/10 font-medium" : "text-white/60"
            }`}
            onClick={() => setMode("signIn")}
            type="button"
          >
            Sign in
          </button>
          <button
            className={`flex-1 rounded-md py-1.5 ${
              mode === "signUp" ? "bg-white/10 font-medium" : "text-white/60"
            }`}
            onClick={() => setMode("signUp")}
            type="button"
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-sm text-white/70">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/30"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-white/70">
              Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/30"
            />
          </div>

          {error && <p className="text-sm text-red-400">{error}</p>}
          {info && <p className="text-sm text-emerald-400">{info}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-emerald-500 py-2 text-sm font-medium text-black hover:bg-emerald-400 disabled:opacity-50"
          >
            {loading
              ? "Please wait..."
              : mode === "signIn"
              ? "Sign in"
              : "Create account"}
          </button>
        </form>
      </div>
      </div>
      <p className="mt-6 text-xs text-white/35">Simulation-powered fantasy football for Sleeper leagues.</p>
    </main>
  );
}
