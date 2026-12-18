import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/auth";
import { DigitalRubixLogo } from "@/components/digital-rubix-logo";

/** Header for the few pages open without login (Help, Privacy, Terms). Internal tool: no sign-up or pricing. */
export function PublicNav() {
  const { user, loading } = useAuth();
  const isLoggedIn = !loading && !!user;
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href={isLoggedIn ? "/chat" : "/sign-in"} className="flex items-center gap-2"><DigitalRubixLogo /></Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/docs" className="font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white">Help</Link>
          <Link href={isLoggedIn ? "/chat" : "/sign-in"}>
            <Button size="sm">{isLoggedIn ? "Open the panel" : "Sign in"}</Button>
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-zinc-200/80 py-6 text-xs text-muted-foreground dark:border-zinc-800">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
        <span>© {new Date().getFullYear()} Digital Rubix · internal tool</span>
        <div className="flex gap-4">
          <Link href="/docs" className="hover:text-foreground">Help</Link>
          <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link href="/terms" className="hover:text-foreground">Terms</Link>
        </div>
      </div>
    </footer>
  );
}
