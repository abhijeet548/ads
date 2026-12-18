import { AskHost } from "@/components/ask";
import React from "react";
import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/context/auth";

import LandingPage from "@/pages/landing";
import DashboardPage from "@/pages/dashboard";
import ConnectionsPage from "@/pages/connections";
import BillingPage from "@/pages/billing";
import SetupPage from "@/pages/setup";
import PricingPage from "@/pages/pricing";
import SettingsPage from "@/pages/settings";
import AdminPage from "@/pages/admin";
import DocsPage from "@/pages/docs";
import AboutPage from "@/pages/about";
import PrivacyPage from "@/pages/privacy";
import TermsPage from "@/pages/terms";
import SignInPage from "@/pages/sign-in";
import SignUpPage from "@/pages/sign-up";
import OnboardingPage from "@/pages/onboarding";
import PromptsPage from "@/pages/prompts";
import SkillsPage from "@/pages/skills";
import FactoryPage from "@/pages/factory";
import ChatPage from "@/pages/chat";
import TeamPage from "@/pages/team";
import { Layout } from "@/components/layout";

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
  return user ? <Redirect to="/chat" /> : <LandingPage />;
}

// Team members (agency employees) work in the owner's workspace: pages about the owner's own setup
// (connections, billing, AI-client setup, team, dashboard) send them to the Ads Assistant.
function ProtectedRoute({ component: Component, ownerOnly }: { component: React.ComponentType; ownerOnly?: boolean }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Redirect to="/sign-in" />;
  if (ownerOnly && user.teamRole && user.teamRole !== "owner") return <Redirect to="/chat" />;
  return <Layout><Component /></Layout>;
}

function AppRoutes() {
  return (
    <Switch>
      <Route path="/" component={HomeRedirect} />
      <Route path="/sign-in" component={SignInPage} />
      <Route path="/sign-up" component={SignUpPage} />
      <Route path="/pricing" component={PricingPage} />
      <Route path="/docs" component={DocsPage} />
      <Route path="/docs/:slug" component={DocsPage} />
      <Route path="/about" component={AboutPage} />
      <Route path="/privacy" component={PrivacyPage} />
      <Route path="/terms" component={TermsPage} />
      <Route path="/onboarding">
        {() => <ProtectedRoute component={OnboardingPage} ownerOnly />}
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
      <Route path="/connections">
        {() => <ProtectedRoute component={ConnectionsPage} ownerOnly />}
      </Route>
      <Route path="/billing">
        {() => <ProtectedRoute component={BillingPage} ownerOnly />}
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
