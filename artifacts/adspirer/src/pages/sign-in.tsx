import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/context/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Zap, Eye, EyeOff, AlertCircle, Sparkles, ArrowRight, ShieldCheck } from "lucide-react";
import { DigitalRubixLogo } from "@/components/digital-rubix-logo";

function GoogleIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

const ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured yet. Please sign in with email.",
  google_denied: "Google sign-in was cancelled.",
  google_failed: "Google sign-in failed. Please try again or use email.",
  not_invited: "This email is not added to the panel. Ask your admin to add you (Team), then sign in again.",
  use_email_or_google: "Facebook / LinkedIn login is not used. Sign in with your email or Google.",
};

export default function SignInPage() {
  const { signIn, user, loading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleOn, setGoogleOn] = useState(false);

  useEffect(() => {
    fetch("/api/auth/social/providers").then((r) => (r.ok ? r.json() : null)).then((d) => setGoogleOn(!!d?.google)).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    const errKey = params.get("error");
    if (errKey && ERROR_MESSAGES[errKey]) setError(ERROR_MESSAGES[errKey]);
  }, []);

  const getRedirectTarget = () => {
    const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    const raw = params.get("redirect");
    if (!raw) return null;
    try {
      const resolved = new URL(raw, window.location.origin);
      if (resolved.origin !== window.location.origin) return null;
      return resolved.pathname + resolved.search + resolved.hash;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!authLoading && user) {
      const target = getRedirectTarget();
      if (target) {
        window.location.href = target;
      } else {
        setLocation("/");
      }
    }
  }, [user, authLoading, setLocation]);

  const isOAuthFlow = (() => {
    const redirect = getRedirectTarget() ?? "";
    return redirect.includes("/authorize") && redirect.includes("response_type=code");
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await signIn(email, password);
      const redirect = getRedirectTarget();
      if (redirect) {
        window.location.href = redirect;
      } else {
        setLocation("/");
      }
    } catch (err: any) {
      setError(err.message ?? "Sign in failed. Check your credentials.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {/* Brand Logo */}
        <div className="flex justify-center mb-8">
          <Link href="/" className="group">
            <DigitalRubixLogo size="lg" />
          </Link>
        </div>

        {/* OAuth Flow Notice */}
        {isOAuthFlow && (
          <div className="bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 rounded-2xl px-4 py-3.5 mb-4 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2.5 shadow-xs">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Connecting Claude to Digital Rubix Ads</p>
              <p className="text-blue-700 dark:text-blue-300 mt-0.5 leading-relaxed">
                Sign in to authorize Claude to read and execute actions on your connected ad networks. You will be redirected back automatically.
              </p>
            </div>
          </div>
        )}

        {/* Main Card */}
        <div className="bg-white dark:bg-zinc-900 rounded-3xl border border-zinc-200/80 dark:border-zinc-800 shadow-sm p-6 sm:p-8">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-white mb-1">
            Sign in
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mb-6">
            Welcome back — access your AI ad control plane.
          </p>

          {error && (
            <div className="bg-red-50 dark:bg-red-950/30 border border-red-200/80 dark:border-red-900/50 text-red-700 dark:text-red-300 rounded-xl px-3.5 py-2.5 text-xs mb-4 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {googleOn && (
            <>
              <a
                href="/api/auth/social/google"
                className="flex items-center justify-center gap-2.5 w-full border border-zinc-200 dark:border-zinc-800 rounded-xl px-4 py-2 mb-5 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:border-zinc-300 transition-colors"
              >
                <GoogleIcon />
                Continue with Google
              </a>
              <div className="relative mb-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-zinc-200 dark:border-zinc-800" />
                </div>
                <div className="relative flex justify-center text-[11px] text-muted-foreground bg-white dark:bg-zinc-900 px-3 uppercase tracking-wider">
                  or use email
                </div>
              </div>
            </>
          )}

          {/* Email / Password Form */}
          <form onSubmit={handleSubmit} className="space-y-4 text-xs sm:text-sm">
            <div>
              <Label htmlFor="email" className="text-xs font-semibold">Email address</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
                className="mt-1 h-9 text-xs sm:text-sm rounded-xl"
                autoComplete="email"
              />
            </div>
            <div>
              <Label htmlFor="password" className="text-xs font-semibold">Password</Label>
              <div className="relative mt-1">
                <Input
                  id="password"
                  type={showPw ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="pr-10 h-9 text-xs sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  aria-label={showPw ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-muted-foreground hover:text-foreground"
                >
                  {showPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <Button
              type="submit"
              className="w-full bg-blue-600 hover:bg-blue-700 text-white h-9 text-xs font-semibold rounded-xl shadow-xs mt-2"
              disabled={loading}
            >
              {loading ? "Signing in…" : "Sign In with Email"}
            </Button>
          </form>
        </div>

        <p className="text-center text-xs text-muted-foreground mt-6">
          Internal tool. No account? Ask your admin to add you.
        </p>
      </div>
    </div>
  );
}
