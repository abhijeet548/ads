import { AskHost } from "@/components/ask";
import React from "react";
import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/context/auth";

const DashboardPage = React.lazy(() => import("@/pages/dashboard"));
const ConnectionsPage = React.lazy(() => import("@/pages/connections"));
const AccountStatusPage = React.lazy(() => import("@/pages/account-status"));
const AppealsPage = React.lazy(() => import("@/pages/appeals"));
const LandingPagesPage = React.lazy(() => import("@/pages/landing-pages"));
const SetupPage = React.lazy(() => import("@/pages/setup"));
const SettingsPage = React.lazy(() => import("@/pages/settings"));
const AdminPage = React.lazy(() => import("@/pages/admin"));
const DocsPage = React.lazy(() => import("@/pages/docs"));
const PrivacyPage = React.lazy(() => import("@/pages/privacy"));
const TermsPage = React.lazy(() => import("@/pages/terms"));
import SignInPage from "@/pages/sign-in";
const PromptsPage = React.lazy(() => import("@/pages/prompts"));
const SkillsPage = React.lazy(() => import("@/pages/skills"));
const LibraryPage = React.lazy(() => import("@/pages/library"));
const FactoryPage = React.lazy(() => import("@/pages/factory"));
const ChatPage = React.lazy(() => import("@/pages/chat"));
const TeamPage = React.lazy(() => import("@/pages/team"));
import { Layout } from "@/components/layout";

// Each page downloads only when opened (sign-in stays in the main file so the first screen is instant).
const PageLoading = () => <div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground" role="status">Loading…</div>;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        if (error?.status >= 400 && error?.status < 500) return false;
        return failureCount < 2;
      },
      staleTime: 30_000,
    },
  },
});

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen flex-col items-center justify-center gap-4 p-8 text-center">
          <p className="text-xl font-semibold">Something went wrong</p>
          <p className="text-sm text-muted-foreground max-w-md">
            {this.state.error?.message ?? "An unexpected error occurred. Please refresh the page."}
          </p>
          <button
            className="rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return <Redirect to={user ? "/chat" : "/sign-in"} />;
}

// Team members (agency employees) work in the owner's workspace: pages about the owner's own setup
// (connections, billing, AI-client setup, team, dashboard) send them to the Ads Assistant.
function ProtectedRoute({ component: Component, ownerOnly }: { component: React.ComponentType; ownerOnly?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Redirect to="/sign-in" />;
  if (ownerOnly && user.teamRole && user.teamRole !== "owner") return <Redirect to="/chat" />;
  return <Layout><React.Suspense fallback={<PageLoading />}><Component /></React.Suspense></Layout>;
}

function AppRoutes() {
  return (
    <React.Suspense fallback={<PageLoading />}>
    <Switch>
      <Route path="/" component={HomeRedirect} />
      <Route path="/sign-in" component={SignInPage} />
      {/* Internal tool: no public sign-up, pricing, about or billing pages. */}
      <Route path="/sign-up">{() => <Redirect to="/sign-in" />}</Route>
      <Route path="/pricing">{() => <Redirect to="/sign-in" />}</Route>
      <Route path="/billing">{() => <Redirect to="/settings" />}</Route>
      <Route path="/docs" component={DocsPage} />
      <Route path="/docs/:slug" component={DocsPage} />
      <Route path="/about">{() => <Redirect to="/sign-in" />}</Route>
      <Route path="/privacy" component={PrivacyPage} />
      <Route path="/terms" component={TermsPage} />
      {/* The old connect wizard was a second copy of Ad accounts → Connect; one place now. */}
      <Route path="/onboarding">{() => <Redirect to="/connections" />}</Route>
      <Route path="/library">
        {() => <ProtectedRoute component={LibraryPage} />}
      </Route>
      <Route path="/chat">
        {() => <ProtectedRoute component={ChatPage} />}
      </Route>
      <Route path="/team">
        {() => <ProtectedRoute component={TeamPage} ownerOnly />}
      </Route>
      <Route path="/dashboard">
        {() => <ProtectedRoute component={DashboardPage} ownerOnly />}
      </Route>
      <Route path="/account-status">
        {() => <ProtectedRoute component={AccountStatusPage} />}
      </Route>
      <Route path="/appeals">
        {() => <ProtectedRoute component={AppealsPage} />}
      </Route>
      <Route path="/landing-pages">
        {() => <ProtectedRoute component={LandingPagesPage} />}
      </Route>
      <Route path="/appeals/:section">
        {() => <ProtectedRoute component={AppealsPage} />}
      </Route>
      <Route path="/landing-pages/:section">
        {() => <ProtectedRoute component={LandingPagesPage} />}
      </Route>
      <Route path="/connections">
        {() => <ProtectedRoute component={ConnectionsPage} ownerOnly />}
      </Route>
      <Route path="/setup">
        {() => <ProtectedRoute component={SetupPage} ownerOnly />}
      </Route>
      <Route path="/settings">
        {() => <ProtectedRoute component={SettingsPage} />}
      </Route>
      <Route path="/admin">
        {() => <ProtectedRoute component={AdminPage} />}
      </Route>
      <Route path="/prompts">
        {() => <ProtectedRoute component={PromptsPage} />}
      </Route>
      <Route path="/factory">
        {() => <ProtectedRoute component={FactoryPage} />}
      </Route>
      <Route path="/skills">
        {() => <ProtectedRoute component={SkillsPage} ownerOnly />}
      </Route>
      <Route>
        <div className="flex h-screen items-center justify-center">
          <h1 className="text-xl font-medium text-muted-foreground">404 — Page not found</h1>
        </div>
      </Route>
    </Switch>
    </React.Suspense>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <WouterRouter base={basePath}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <TooltipProvider>
              <AppRoutes />
              <Toaster />
              <AskHost />
            </TooltipProvider>
          </AuthProvider>
        </QueryClientProvider>
      </WouterRouter>
    </ErrorBoundary>
  );
}

export default App;
