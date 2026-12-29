import { useEffect, useState, type ComponentType } from "react";
import { useLocation, useSearch } from "wouter";
import {
  ArrowDown, ArrowRight, BarChart3, Bell, BookOpen, Bot, Brain, CheckCircle2, ClipboardCheck, Eye, FileSpreadsheet, Film,
  HelpCircle, KeyRound, Layers, Link2, ListChecks, Lock, MessageSquare, MousePointerClick, PauseCircle, Pencil,
  Plug, Power, Rocket, Search, Settings, Shield, ShieldCheck, Sparkles, Tag, Upload, UserPlus, Users, Wand2, X,
  Download, Globe, LifeBuoy, Send, AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Picture guides: for every page, what it is for, the 3-4 steps in pictures, and what each option on it means.
 * Shown once as a card at the top of a page (close it with "Got it"), and any time from the "?" button in the top bar.
 */
type Icon = ComponentType<{ className?: string }>;
interface Step { icon: Icon; title: string; text: string }
interface Term { icon: Icon; term: string; meaning: string }
export interface Guide { title: string; what: string; steps: Step[]; terms?: Term[]; safe?: string }

const SAFE = "Safe: everything is built PAUSED. Nothing spends money until you switch it on yourself in your ad account.";

export const GUIDES: Record<string, Guide> = {
  "/account-status": {
    title: "Account status",
    what: "Every Google Ads account in your MCCs and what happened to it: active, suspended, cancelled or closed, with date and time. Checked every hour. It only reads.",
    steps: [
      { icon: Eye, title: "See today", text: "The top boxes: what was suspended, became active again, closed or new today." },
      { icon: ListChecks, title: "Change log", text: "Every change with date and time; pick today, the last 7 days or any dates." },
      { icon: Search, title: "All accounts", text: "Search any account and see its status now." },
      { icon: LifeBuoy, title: "Suspended?", text: "The red box opens the Appeal helper, which prepares the appeal." },
    ],
    terms: [
      { icon: Layers, term: "MCC", meaning: "The manager account the ad accounts sit under. Pick one at the top, or All MCCs." },
      { icon: Power, term: "In use & health", meaning: "Accounts that ran ads recently, and problems to look at." },
      { icon: Bell, term: "Check now", meaning: "Reads all accounts again now, instead of waiting for the hourly check." },
    ],
    safe: "Safe: this page only reads your accounts. Nothing is changed.",
  },
  "/appeals": {
    title: "Appeals → To appeal",
    what: "Your suspended Google Ads accounts that have no appeal yet, the most important first (money spent, still in use, first account of a same-website group).",
    steps: [
      { icon: Search, title: "Copy Google's reason", text: "Open the account in Google Ads and copy the reason from the red notice at the top." },
      { icon: Wand2, title: "Prepare appeal", text: "Click Prepare appeal next to the account and paste the reason. The panel collects proof and writes the appeal." },
      { icon: Pencil, title: "Fix the points", text: "Do the fixes in the report (for example on the website), then read the appeal text." },
      { icon: Send, title: "Send in Google Ads", text: "Send the appeal yourself (red notice → Contact us), then click Appeal sent. It moves to In progress." },
    ],
    terms: [
      { icon: Power, term: "in use", meaning: "The account ran ads recently: usually worth appealing first." },
      { icon: Globe, term: "Same website", meaning: "Other suspended accounts with the same website. Appeal the one marked 'Appeal this one first'." },
      { icon: FileSpreadsheet, term: "Spend 90 d", meaning: "Money spent in the last 90 days, in the account's own currency." },
      { icon: Layers, term: "MCC", meaning: "Pick one manager account at the top right, or All MCCs." },
    ],
    safe: "Safe: the panel never sends an appeal and never changes the account. You send it in Google Ads.",
  },
  "/appeals/progress": {
    title: "Appeals → In progress",
    what: "Every appeal that was started: reports being prepared, ready to send, sent and waiting for Google, and rejected ones.",
    steps: [
      { icon: Eye, title: "Report ready", text: "Open it: the fixes, the documents to keep ready and the appeal text (Copy)." },
      { icon: Send, title: "Appeal sent", text: "After you send it in Google Ads, click Appeal sent so the team knows." },
      { icon: CheckCircle2, title: "Won by itself", text: "The hourly check marks it won when Google switches the account on again." },
      { icon: Pencil, title: "Rejected?", text: "Mark it rejected, then Prepare again with Google's new answer." },
    ],
    safe: "Safe: nothing is sent to Google from the panel.",
  },
  "/appeals/report": {
    title: "Appeals → Report",
    what: "How appeals are going: prepared, sent, won and rejected in a period, suspended accounts per MCC, and every earlier appeal.",
    steps: [
      { icon: BarChart3, title: "Pick a period", text: "7, 30, 90 or 365 days for the 5 numbers at the top." },
      { icon: Layers, title: "Per MCC", text: "How many accounts are suspended, waiting, sent or rejected in each MCC." },
      { icon: ListChecks, title: "Earlier appeals", text: "Accounts that are active again, with the appeal that was sent." },
      { icon: Download, title: "CSV", text: "Every suspended account and appeal, for Excel / Google Sheets." },
    ],
    safe: "Safe: only reads.",
  },
  "/landing-pages": {
    title: "Landing pages → Overview",
    what: "The result of the last check: how many landing pages of your live Google Ads ads miss the lead tag (so leads are not counted), and what to do.",
    steps: [
      { icon: Eye, title: "Read the 4 boxes", text: "Need the tag · Already fine · Use Tag Manager · Account has no lead conversion." },
      { icon: Tag, title: "Open Pages to fix", text: "The pages that need the tag, by website, with the code to copy." },
      { icon: Upload, title: "Paste and Publish", text: "In the page builder, paste the code into the page's Conversion section and Publish." },
      { icon: BarChart3, title: "Check again", text: "After 7 days run a new check (Setup). Report shows what was fixed." },
    ],
    terms: [
      { icon: Tag, term: "Lead tag", meaning: "A small Google Ads code on the thank-you page that counts one lead when someone sends the form." },
      { icon: Lock, term: "Last 7 days", meaning: "Pages made or changed in the last 7 days are always left out." },
    ],
    safe: "Safe: this only reads your pages and accounts. Nothing on any page or account is changed.",
  },
  "/landing-pages/fix": {
    title: "Landing pages → Pages to fix",
    what: "Every page that needs the tag, grouped by website, with the exact code for that page (from its Google Ads account).",
    steps: [
      { icon: Search, title: "Find a website", text: "Search by website or account. Biggest websites are on top." },
      { icon: Eye, title: "Open it", text: "Click the website to see its pages and the code." },
      { icon: Upload, title: "Copy code → page builder", text: "Copy code, paste it into that page's Conversion section in the page builder, Publish." },
      { icon: CheckCircle2, title: "Tick it", text: "Tick the website when done (only for you, to keep track)." },
    ],
    terms: [
      { icon: AlertTriangle, term: "Use Tag Manager", meaning: "Those pages use Google Tag Manager: add the conversion tag in Tag Manager instead." },
      { icon: KeyRound, term: "No lead conversion", meaning: "The account has no lead conversion yet: create one in Google Ads (Goals → Conversions), then check again." },
      { icon: Download, term: "Download all", meaning: "The same list as a CSV, with the code in the last column." },
    ],
    safe: "Safe: the panel never changes the pages. You paste the code yourself.",
  },
  "/landing-pages/report": {
    title: "Landing pages → Report",
    what: "Per Google Ads account and per MCC: how many pages need the tag, are fine or use Tag Manager; and what changed since the check before.",
    steps: [
      { icon: CheckCircle2, title: "Since the check before", text: "Fixed, still missing and new pages (only compared with a check made the same way)." },
      { icon: Users, title: "By account", text: "Which Google Ads accounts have pages to fix, biggest first." },
      { icon: Layers, title: "By MCC", text: "The same per manager account, for the person who runs it." },
      { icon: Download, title: "CSV", text: "Download the table for Excel / Google Sheets." },
    ],
    safe: "Safe: only reads.",
  },
  "/landing-pages/all": {
    title: "Landing pages → All pages",
    what: "Every page that was checked, with its result and the reason in plain words. Use it to look up one page.",
    steps: [
      { icon: Search, title: "Search", text: "Type part of the page address, a reason or an account number." },
      { icon: ListChecks, title: "Filter", text: "Needs the tag · Already fine · Not needed / left alone · Could not read." },
      { icon: Eye, title: "Open a page", text: "See which accounts use it, what was found on it and what to add." },
      { icon: Download, title: "CSV", text: "Download what you see." },
    ],
    safe: "Safe: only reads.",
  },
  "/landing-pages/setup": {
    title: "Landing pages → Setup",
    what: "Done once: give the panel read-only access to the Google Cloud buckets with your pages, and add the websites. Then start a check whenever you want.",
    steps: [
      { icon: Plug, title: "1. Google Cloud", text: "Choose the key file (read only). It stays on the server and is never shown again." },
      { icon: Globe, title: "2. Websites", text: "Add all buckets from Google Cloud with one click. Each bucket named after a website serves that website." },
      { icon: BarChart3, title: "3. Start check", text: "About 10–15 minutes. You can leave the page; the result appears in Overview." },
      { icon: ListChecks, title: "Past checks", text: "Every check with its numbers; open one to see all its pages." },
    ],
    safe: "Safe: read-only access. Nothing on the pages is changed.",
  },
  "/chat": {
    title: "Ads Assistant (chat)",
    what: "Talk to the AI like a team member. It reads your ad accounts, builds campaigns, explains results, and suggests improvements.",
    steps: [
      { icon: Users, title: "Pick accounts", text: "Choose which ad accounts this chat may work on (top bar: Accounts)." },
      { icon: MessageSquare, title: "Ask in your words", text: "Type or speak, Hinglish is fine. e.g. \"Make a Google Search campaign for Bollineni Zion, ₹1500/day, Chennai\"." },
      { icon: Upload, title: "Attach files", text: "Paperclip: photos, videos, PDF, Excel. Say which project the photos are for." },
      { icon: ClipboardCheck, title: "Check and say OK", text: "It shows a summary first. After your OK it is built PAUSED and appears in Campaigns." },
    ],
    terms: [
      { icon: Users, term: "Accounts / Working on", meaning: "The ad accounts this chat is allowed to touch. Other accounts are never read or changed." },
      { icon: Tag, term: "Project (on photos)", meaning: "Which project a photo or video belongs to. It is used only in that project's campaigns." },
      { icon: FileSpreadsheet, term: "Spreadsheet mode", meaning: "Upload a sheet with many projects; each correct row becomes one campaign." },
      { icon: Bot, term: "Checked N things", meaning: "The tools the AI used to answer (click to see them)." },
      { icon: Pencil, term: "Continue where it stopped", meaning: "If a reply failed (limit, key), press it to carry on without retyping." },
    ],
    safe: SAFE,
  },
  "/factory": {
    title: "Campaigns",
    what: "Every campaign the AI built or manages, from idea to ready-to-switch-on. One place to review, change and track.",
    steps: [
      { icon: Rocket, title: "New campaign", text: "Chat, a short form, or a spreadsheet for many at once." },
      { icon: Wand2, title: "AI plans and writes", text: "Keyword research, ad texts, sitelinks, following your playbook and rules." },
      { icon: ShieldCheck, title: "Code checks and builds", text: "Policy, RERA, limits checked, then built in the ad account PAUSED." },
      { icon: Power, title: "You switch it on", text: "Review it here, then turn it on yourself in your ad account." },
    ],
    terms: [
      { icon: ListChecks, term: "Home", meaning: "What needs you now, what is being built, what is in the ad account." },
      { icon: Rocket, term: "New campaign", meaning: "Start one (form) or many (spreadsheet). Builder, project, max CPC are optional extras." },
      { icon: Layers, term: "My campaigns", meaning: "The full list with search and account filter. Click one to see exactly what was built." },
      { icon: Eye, term: "Ready for review", meaning: "Built PAUSED and checked. Look at it, then switch it on in the ad platform." },
      { icon: Pencil, term: "Change or improve", meaning: "Ask for edits or an optimisation; changes are applied only after approval." },
      { icon: BookOpen, term: "Settings → Playbooks", meaning: "The fixed process per campaign type (naming, match types, bidding, steps)." },
      { icon: Brain, term: "Settings → Knowledge", meaning: "Approved lessons and libraries (keywords, copy patterns, policies) the AI uses." },
      { icon: Link2, term: "Settings → Bring in campaigns", meaning: "Pull campaigns that already exist in an account, so the AI knows them and avoids duplicates." },
      { icon: KeyRound, term: "Settings → AI keys", meaning: "Which AI (Claude / Gemini) writes the campaigns, and its cost." },
    ],
    safe: SAFE,
  },
  "/library": {
    title: "Library",
    what: "All photos, videos and files your team uploaded, grouped by project, ready to use in ads.",
    steps: [
      { icon: Tag, title: "Type the project", text: "e.g. Bollineni Zion. Every file is tied to one project." },
      { icon: Upload, title: "Upload", text: "Photos (no text on them for Google) and videos up to 95 MB." },
      { icon: MessageSquare, title: "Use in chat", text: "\"Use my Bollineni Zion photos\". Only that project's files are used." },
    ],
    terms: [
      { icon: Tag, term: "No project", meaning: "Files without a project are never put into ads. Use the pencil to set one." },
      { icon: Film, term: "Videos", meaning: "Used in Meta ads. Google video ads need a YouTube link instead." },
      { icon: Link2, term: "Link", meaning: "Copies the file's web link (ad platforms download it from there)." },
      { icon: Lock, term: "Wrong-photo guard", meaning: "The system refuses another project's or another team's file in a campaign." },
    ],
  },
  "/dashboard": {
    title: "Performance",
    what: "What your ad accounts spent and got: spend, clicks, leads, cost per lead. Read-only, nothing is changed.",
    steps: [
      { icon: BarChart3, title: "Pick a period", text: "Last 7, 30 days and so on (top right)." },
      { icon: Eye, title: "Read the numbers", text: "Each account in its own currency (₹ for Indian accounts)." },
      { icon: MessageSquare, title: "Ask why", text: "In the chat: \"Why did leads drop this week?\" for an explanation and fixes." },
    ],
    terms: [
      { icon: MousePointerClick, term: "CTR", meaning: "Of 100 people who saw the ad, how many clicked." },
      { icon: BarChart3, term: "CPC / CPL", meaning: "Cost per click / cost per lead, in the account currency." },
      { icon: CheckCircle2, term: "Conversions / leads", meaning: "Form fills or calls counted by Google / Meta tracking." },
    ],
  },
  "/connections": {
    title: "Ad accounts",
    what: "Connect Google Ads and Meta once. The panel and the AI then work on those accounts.",
    steps: [
      { icon: Plug, title: "Connect", text: "Click Connect and sign in with the login that has access to your ad accounts." },
      { icon: ListChecks, title: "Pick accounts", text: "Choose which client accounts the AI may use." },
      { icon: Bell, title: "Stay connected", text: "The bell warns you before a login expires (Meta about every 60 days)." },
    ],
    terms: [
      { icon: Users, term: "Signed in as", meaning: "Whose Google / Meta login the panel uses for that platform." },
      { icon: Pencil, term: "Switch login", meaning: "Use a different login. The old one keeps working until the new sign-in succeeds." },
      { icon: X, term: "Disconnect", meaning: "Removes the login: the panel can no longer read or build in that platform." },
      { icon: Layers, term: "MCC / manager", meaning: "A Google account that holds client accounts. Campaigns go into client accounts, not the MCC." },
    ],
  },
  "/skills": {
    title: "AI rules & memory",
    what: "Your business rules the AI always follows: brand voice, true project facts, words to avoid, how to talk to you.",
    steps: [
      { icon: Pencil, title: "Write a rule", text: "Plain words, e.g. \"Never use the word cheap. Tone: premium.\"" },
      { icon: Tag, title: "Pick a platform", text: "All platforms, or only Google / Meta." },
      { icon: Bot, title: "AI follows it", text: "In every chat and every campaign it writes." },
    ],
    terms: [
      { icon: Brain, term: "Rule (this page)", meaning: "About your business: facts, voice, wording, audience." },
      { icon: BookOpen, term: "Playbook (Campaigns → Settings)", meaning: "About the process: structure, naming, match types, bidding. Wins if they disagree." },
      { icon: Power, term: "On / off switch", meaning: "Pause a rule without deleting it." },
      { icon: Shield, term: "Yellow warning", meaning: "The rule talks about process; move it to the playbook." },
    ],
  },
  "/team": {
    title: "Team",
    what: "Add people who use the panel, choose exactly which ad platforms and accounts each one may use, and see who did what.",
    steps: [
      { icon: UserPlus, title: "Add a member", text: "Email + temporary password. There is no public sign-up: only you add people." },
      { icon: Lock, title: "Choose access", text: "Tick platforms (Google, Meta…) and, if needed, only some ad accounts." },
      { icon: Shield, title: "Pick a role", text: "Member makes campaigns; Reviewer can also approve changes." },
      { icon: Eye, title: "Watch activity", text: "Activity log: every change and AI action, by person." },
    ],
    terms: [
      { icon: Users, term: "Member", meaning: "Can chat and create campaigns (built PAUSED); changes to running campaigns wait for approval." },
      { icon: ShieldCheck, term: "Reviewer", meaning: "Can also approve edits and optimisations." },
      { icon: Lock, term: "Access", meaning: "Platforms and accounts this person may use. The server refuses everything else, in the panel chat, Campaigns and the Claude app." },
      { icon: Layers, term: "Only some accounts", meaning: "For Google / Meta: the person sees and works only on the ticked client accounts." },
      { icon: ListChecks, term: "Activity log", meaning: "Who changed what, which AI actions ran on which account, and what was refused. No passwords or keys are stored." },
      { icon: Bell, term: "Login activity", meaning: "Every sign-in (and failed attempt) with IP and device." },
    ],
  },
  "/settings": {
    title: "My account",
    what: "Your name, password and security.",
    steps: [
      { icon: Pencil, title: "Edit profile", text: "Change your name." },
      { icon: Lock, title: "Password", text: "Change password (same as in the account menu, top right)." },
      { icon: Users, title: "Leaving?", text: "Your admin removes access on the Team page; your work stays." },
    ],
  },
  "/prompts": {
    title: "Prompt library",
    what: "Ready-made instructions for every tool the AI has. Copy one or open it straight in the chat.",
    steps: [
      { icon: Search, title: "Find", text: "Search or pick a category (Campaigns, Keywords, Reports…)." },
      { icon: MessageSquare, title: "Ask in chat", text: "\"Ask in chat\" opens it in the Ads Assistant; change the names and ₹ first." },
      { icon: PauseCircle, title: "Stays safe", text: "Prompts create things PAUSED; the \"switch on\" badge means you do that in the ad platform." },
    ],
  },
  "/setup": {
    title: "Use from Claude / ChatGPT",
    what: "Use your ad accounts from the Claude app, ChatGPT, Cursor or Gemini through our connector.",
    steps: [
      { icon: KeyRound, title: "Create a key", text: "Or sign in through the Claude connector." },
      { icon: Plug, title: "Add the connector", text: "Paste the link in the other app's connector settings." },
      { icon: MessageSquare, title: "Chat there", text: "Same tools, same safety: built PAUSED, switched on by you." },
    ],
  },
  "/admin": {
    title: "Administration",
    what: "Owner controls: users, platform keys, logs and health. Day-to-day work does not need this page.",
    steps: [
      { icon: Users, title: "Users", text: "Who can sign in (view only). Add or remove people in Team." },
      { icon: KeyRound, title: "Keys & integrations", text: "Google / Meta app keys. Removing a key switches that platform off." },
      { icon: Eye, title: "Logs and health", text: "Activity log, AI tools list, login expiry, alerts." },
    ],
    terms: [
      { icon: Bell, term: "Alerts", meaning: "Send a message to everyone's bell." },
      { icon: ListChecks, term: "Activity log", meaning: "Every tool the AI used, when, and if it worked." },
      { icon: Bot, term: "AI tools list", meaning: "All tools the AI can use (always in sync with the prompt library)." },
      { icon: Lock, term: "Login expiry", meaning: "When each platform login needs renewing." },
    ],
  },
};

const DISMISS_KEY = "drx_guides_seen";
const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) ?? "[]"); } catch { return []; } };

export function guideFor(path: string): { key: string; guide: Guide } | null {
  const key = Object.keys(GUIDES).filter((k) => path === k || path.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0];
  return key ? { key, guide: GUIDES[key] } : null;
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-col gap-2 md:flex-row md:items-stretch">
      {steps.map((s, i) => (
        <li key={s.title} className="flex flex-col md:flex-1 md:flex-row md:items-center">
          <div className="flex flex-1 items-start gap-3 rounded-xl border border-border bg-card p-3">
            <div className="relative shrink-0">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><s.icon className="h-5 w-5" /></div>
              <span className="absolute -left-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{i + 1}</span>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">{s.title}</div>
              <div className="text-xs leading-snug text-muted-foreground">{s.text}</div>
            </div>
          </div>
          {i < steps.length - 1 && (
            <div className="flex justify-center py-0.5 text-muted-foreground md:px-1 md:py-0">
              <ArrowDown className="h-4 w-4 md:hidden" /><ArrowRight className="hidden h-4 w-4 md:block" />
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function Terms({ terms }: { terms: Term[] }) {
  return (
    <div>
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What each option means</div>
      <dl className="grid gap-2 sm:grid-cols-2">
        {terms.map((t) => (
          <div key={t.term} className="flex items-start gap-2.5 rounded-lg bg-muted/50 p-2.5">
            <t.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <dt className="text-xs font-semibold text-foreground">{t.term}</dt>
              <dd className="text-xs leading-snug text-muted-foreground">{t.meaning}</dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Body({ guide, withTerms }: { guide: Guide; withTerms: boolean }) {
  return (
    <div className="space-y-3">
      <Steps steps={guide.steps} />
      {guide.safe && (
        <p className="flex items-start gap-2 rounded-lg border border-emerald-300/70 bg-emerald-50 p-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />{guide.safe}
        </p>
      )}
      {withTerms && guide.terms?.length ? <Terms terms={guide.terms} /> : null}
    </div>
  );
}

/** Card at the top of a page, shown until the person closes it ("Got it"); the "?" button brings it back. */
export function PageGuideCard() {
  const [location] = useLocation();
  const found = guideFor(location);
  const [hidden, setHidden] = useState<string[]>(seen);
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [location]);
  useEffect(() => {
    const show = (e: Event) => { const k = (e as CustomEvent<string>).detail; setHidden((h) => h.filter((x) => x !== k)); };
    window.addEventListener("drx-show-guide", show);
    return () => window.removeEventListener("drx-show-guide", show);
  }, []);
  if (!found || location === "/chat" || hidden.includes(found.key)) return null;
  const { key, guide } = found;
  const close = () => { const next = [...new Set([...seen(), key])]; localStorage.setItem(DISMISS_KEY, JSON.stringify(next)); setHidden(next); };
  return (
    <section aria-label={`How ${guide.title} works`} className="mb-5 rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/5 to-transparent p-4">
      <div className="mb-3 flex items-start gap-3">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">How this page works</h2>
          <p className="text-xs text-muted-foreground">{guide.what}</p>
        </div>
        <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={close}>Got it</Button>
      </div>
      <Body guide={guide} withTerms={more} />
      {guide.terms?.length ? (
        <button type="button" onClick={() => setMore((m) => !m)} className="tap relative mt-2 text-xs font-medium text-primary hover:underline">
          {more ? "Hide the meanings" : `What do the options on this page mean? (${guide.terms.length})`}
        </button>
      ) : null}
    </section>
  );
}

/** "?" button in the top bar: the full picture guide for the current page, any time. */
export function PageGuideButton() {
  const [location] = useLocation();
  useSearch();
  const found = guideFor(location);
  const [open, setOpen] = useState(false);
  if (!found) return null;
  const { key, guide } = found;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`How ${guide.title} works`} aria-label="How this page works"
        className="w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-2xs shrink-0">
        <HelpCircle className="w-4 h-4" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Settings className="h-4 w-4 text-primary" />{guide.title}: how it works</DialogTitle>
            <DialogDescription>{guide.what}</DialogDescription>
          </DialogHeader>
          <Body guide={guide} withTerms />
          {location !== "/chat" && (
            <button type="button" className="text-xs font-medium text-primary hover:underline self-start"
              onClick={() => {
                localStorage.setItem(DISMISS_KEY, JSON.stringify(seen().filter((x) => x !== key)));
                window.dispatchEvent(new CustomEvent("drx-show-guide", { detail: key }));
                setOpen(false);
              }}>
              Show this guide at the top of the page again
            </button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
