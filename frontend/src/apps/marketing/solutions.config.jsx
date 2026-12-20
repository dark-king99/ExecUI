import { lazy } from "react";
import {
  Mail, Workflow, Image, CalendarClock, LayoutDashboard, Building2, Users, Target, Database, Share2, Fingerprint, PieChart, Rocket, BarChart3, LineChart, Crosshair, FileBarChart, FlaskConical, Lightbulb, ShoppingCart, Package, Megaphone, Inbox, TrendingUp, Globe, MessageSquareText, SlidersHorizontal, SquarePen,
  FileText,
} from "lucide-react";

/**
 * Marketing — solution-based architecture.
 *
 * Each "solution" is a sub-service (modelled on Salesforce Marketing)
 * that owns MULTIPLE pages. This config is the single source of truth that
 * drives the sidebar, the route table, the solutions launcher, and the
 * per-solution tab chrome. The first page of each solution is its root path.
 */
export const SOLUTIONS = [
  {
    id: "engagement",
    name: "Engagement",
    short: "Engagement",
    tagline: "Email, mobile & cross-channel journeys",
    description:
      "Plan, build, and automate one-to-one customer journeys across email, mobile, and the web — the core of Marketing Engagement.",
    icon: Megaphone,
    color: "violet",
    pages: [
      { id: "overview",   label: "Overview",          icon: LayoutDashboard, path: "/marketing/engagement",            component: lazy(() => import("./solutions/engagement/Overview")) },
      { id: "email",      label: "Email Studio",       icon: Mail,            path: "/marketing/engagement/email",      component: lazy(() => import("./solutions/engagement/EmailStudio")) },
      { id: "journeys",   label: "Journey Tab",        icon: Workflow,        path: "/marketing/engagement/journeys",   component: lazy(() => import("./solutions/engagement/JourneyBuilder")) },
      { id: "content",    label: "Content Studio",     icon: Image,           path: "/marketing/engagement/content",    component: lazy(() => import("./solutions/engagement/ContentBuilder")) },
      { id: "automation", label: "Automation Studio",  icon: CalendarClock,   path: "/marketing/engagement/automation", component: lazy(() => import("./solutions/engagement/AutomationStudio")) },
    ],
  },
  {
    id: "account-engagement",
    name: "Account Engagement",
    short: "Account Engagement",
    tagline: "Prospects, scores and grades",
    description:
      "See who is paying attention: every contact with an engagement score, the reasons for it, and where they are with you.",
    icon: Building2,
    color: "sky",
    pages: [
      { id: "overview",  label: "Overview",           icon: LayoutDashboard, path: "/marketing/account-engagement",          component: lazy(() => import("./solutions/account-engagement/Overview")) },
      { id: "prospects", label: "Prospects",          icon: Users,           path: "/marketing/account-engagement/prospects", component: lazy(() => import("./solutions/account-engagement/Prospects")) },
      { id: "scoring",   label: "Scoring & Grading",  icon: Target,          path: "/marketing/account-engagement/scoring",   component: lazy(() => import("./solutions/account-engagement/Scoring")) },
    ],
  },
  {
    id: "personalization",
    name: "Personalization",
    short: "Personalization",
    tagline: "Banners and popups on your website",
    description:
      "Show a banner or popup on your own website, choose the pages and dates, and compare two versions by clicks.",
    icon: SlidersHorizontal,
    color: "pink",
    pages: [
      { id: "overview",  label: "Overview",          icon: LayoutDashboard, path: "/marketing/personalization",            component: lazy(() => import("./solutions/personalization/Overview")) },
      { id: "campaigns", label: "Web Campaigns",     icon: Globe,        path: "/marketing/personalization/campaigns",  component: lazy(() => import("./solutions/personalization/Campaigns")) },
    ],
  },
  {
    id: "datacloud",
    name: "Customer Data",
    short: "Customer Data",
    tagline: "Unified profiles & segmentation (CDP)",
    description:
      "Bring in data from forms, files and your own systems, see everything about one person in one place, and build audiences.",
    icon: Database,
    color: "indigo",
    pages: [
      { id: "overview",   label: "Overview",            icon: LayoutDashboard, path: "/marketing/datacloud",            component: lazy(() => import("./solutions/datacloud/Overview")) },
      { id: "streams",    label: "Data Streams",        icon: Share2,          path: "/marketing/datacloud/streams",    component: lazy(() => import("./solutions/datacloud/DataStreams")) },
      { id: "identity",   label: "Customer Profiles", icon: Fingerprint,     path: "/marketing/datacloud/identity",   component: lazy(() => import("./solutions/datacloud/Identity")) },
      { id: "segments",   label: "Segments",            icon: PieChart,        path: "/marketing/datacloud/segments",   component: lazy(() => import("./solutions/datacloud/Segments")) },
      { id: "activation", label: "Use & Export",        icon: Rocket,          path: "/marketing/datacloud/activation", component: lazy(() => import("./solutions/datacloud/Activation")) },
    ],
  },
  {
    id: "intelligence",
    name: "Intelligence",
    short: "Intelligence",
    tagline: "Cross-channel analytics & attribution",
    description:
      "See what each channel and campaign brought in, what it cost, and which steps led to the deals you won.",
    icon: BarChart3,
    color: "amber",
    pages: [
      { id: "overview",    label: "Overview",         icon: LayoutDashboard, path: "/marketing/intelligence",             component: lazy(() => import("./solutions/intelligence/Overview")) },
      { id: "channels",    label: "Channel Analytics", icon: LineChart,      path: "/marketing/intelligence/channels",    component: lazy(() => import("./solutions/intelligence/ChannelPerformance")) },
      { id: "attribution", label: "Attribution",      icon: Crosshair,       path: "/marketing/intelligence/attribution", component: lazy(() => import("./solutions/intelligence/Attribution")) },
      { id: "reports",     label: "Campaigns",        icon: FileBarChart,    path: "/marketing/intelligence/reports",     component: lazy(() => import("./solutions/intelligence/Reports")) },
    ],
  },
  {
    id: "einstein",
    name: "ExecAI",
    short: "ExecAI",
    tagline: "Content drafts, experiments and customer signals",
    description:
      "Draft copy, find out which version works better, and see which customers need attention and why.",
    icon: MessageSquareText,
    color: "emerald",
    pages: [
      { id: "overview",    label: "Overview",            icon: LayoutDashboard, path: "/marketing/einstein",             component: lazy(() => import("./solutions/einstein/Overview")) },
      { id: "content",     label: "Content Drafts",      icon: FileText,        path: "/marketing/einstein/content",     component: lazy(() => import("./solutions/einstein/ContentGeneration")) },
      { id: "experiments", label: "Experiments",         icon: FlaskConical,    path: "/marketing/einstein/experiments", component: lazy(() => import("./solutions/einstein/Experiments")) },
      { id: "predictive",  label: "Customer Signals",    icon: Lightbulb,       path: "/marketing/einstein/predictive",  component: lazy(() => import("./solutions/einstein/Predictive")) },
    ],
  },
  {
    id: "commerce",
    name: "Commerce",
    short: "Commerce",
    tagline: "Orders, buyers and sources",
    description:
      "Your won deals as orders: what was bought, by whom, where it came from, and which audiences buy.",
    icon: ShoppingCart,
    color: "rose",
    pages: [
      { id: "overview",  label: "Overview",   icon: LayoutDashboard, path: "/marketing/commerce",           component: lazy(() => import("./solutions/commerce/Overview")) },
      { id: "orders",    label: "Orders",     icon: Package,         path: "/marketing/commerce/orders",    component: lazy(() => import("./solutions/commerce/Orders")) },
      { id: "audiences", label: "Audiences",  icon: Crosshair,       path: "/marketing/commerce/audiences", component: lazy(() => import("./solutions/commerce/Audiences")) },
    ],
  },
  {
    id: "social",
    name: "Social",
    short: "Social",
    tagline: "Plan, post and answer",
    description:
      "Write and schedule posts, get a reminder when one is due, keep track of replies, and record how each post did.",
    icon: Share2,
    color: "sky",
    pages: [
      { id: "composer",  label: "Composer",  icon: SquarePen,      path: "/marketing/social",           component: lazy(() => import("./solutions/social/Composer")) },
      { id: "calendar",  label: "Calendar",  icon: CalendarClock, path: "/marketing/social/calendar",  component: lazy(() => import("./solutions/social/Calendar")) },
      { id: "inbox",     label: "Inbox",     icon: Inbox,         path: "/marketing/social/inbox",     component: lazy(() => import("./solutions/social/Inbox")) },
      { id: "growth",    label: "Growth",    icon: TrendingUp,    path: "/marketing/social/growth",    component: lazy(() => import("./solutions/social/Growth")) },
      { id: "accounts",  label: "Accounts",  icon: Share2,        path: "/marketing/social/accounts",  component: lazy(() => import("./solutions/social/Accounts")) },
      { id: "analytics", label: "Analytics", icon: BarChart3,     path: "/marketing/social/analytics", component: lazy(() => import("./solutions/social/Analytics")) },
    ],
  },
];

/** Flat route table consumed by the router. */
// Each route carries the solution that owns it, so the router can refuse a page
// the organization's plan doesn't include — not just the module it sits in.
export const MARKETING_ROUTES = SOLUTIONS.flatMap((s) =>
  s.pages.map((p) => ({ path: p.path, Component: p.component, solution: s.id }))
);

/** Find the solution that owns a given pathname. */
export function getSolutionByPath(pathname) {
  // Prefer the most specific (longest) matching root path.
  let match = null;
  for (const s of SOLUTIONS) {
    const root = s.pages[0].path;
    if (pathname === root || pathname.startsWith(root + "/")) {
      if (!match || root.length > match.pages[0].path.length) match = s;
    }
  }
  return match;
}

/** Accent color classes keyed by solution color. Static strings for Tailwind. */
export const SOLUTION_COLORS = {
  violet: { text: "text-violet-600 dark:text-violet-400", bg: "bg-violet-600", soft: "bg-violet-50 dark:bg-violet-500/10", softText: "text-violet-700 dark:text-violet-400", ring: "ring-violet-500/30", grad: "from-violet-500 to-purple-600", chip: "bg-violet-50 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400", stat: "violet" },
  sky:    { text: "text-sky-600 dark:text-sky-400",       bg: "bg-sky-600",    soft: "bg-sky-50 dark:bg-sky-500/10",       softText: "text-sky-700 dark:text-sky-400",       ring: "ring-sky-500/30",    grad: "from-sky-500 to-blue-600",      chip: "bg-sky-50 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400",          stat: "sky" },
  pink:   { text: "text-pink-600 dark:text-pink-400",     bg: "bg-pink-600",   soft: "bg-pink-50 dark:bg-pink-500/10",     softText: "text-pink-700 dark:text-pink-400",     ring: "ring-pink-500/30",   grad: "from-pink-500 to-rose-600",     chip: "bg-pink-50 text-pink-600 dark:bg-pink-900/30 dark:text-pink-400",       stat: "red" },
  indigo: { text: "text-indigo-600 dark:text-indigo-400", bg: "bg-indigo-600", soft: "bg-indigo-50 dark:bg-indigo-500/10", softText: "text-indigo-700 dark:text-indigo-400", ring: "ring-indigo-500/30", grad: "from-indigo-500 to-violet-600", chip: "bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400", stat: "indigo" },
  amber:  { text: "text-amber-600 dark:text-amber-400",   bg: "bg-amber-600",  soft: "bg-amber-50 dark:bg-amber-500/10",   softText: "text-amber-700 dark:text-amber-400",   ring: "ring-amber-500/30",  grad: "from-amber-500 to-orange-600",  chip: "bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400",    stat: "amber" },
  emerald:{ text: "text-emerald-600 dark:text-emerald-400",bg: "bg-emerald-600",soft: "bg-emerald-50 dark:bg-emerald-500/10",softText: "text-emerald-700 dark:text-emerald-400",ring: "ring-emerald-500/30",grad: "from-emerald-500 to-teal-600",  chip: "bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400", stat: "emerald" },
  rose:   { text: "text-rose-600 dark:text-rose-400",     bg: "bg-rose-600",   soft: "bg-rose-50 dark:bg-rose-500/10",     softText: "text-rose-700 dark:text-rose-400",     ring: "ring-rose-500/30",   grad: "from-rose-500 to-pink-600",     chip: "bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400",       stat: "red" },
};

/** Every solution shares one quiet style; colour is kept for status, not identity. */
const NEUTRAL = {
  text: "text-slate-600 dark:text-slate-300",
  bg: "bg-indigo-600",
  soft: "bg-slate-100 dark:bg-slate-800",
  softText: "text-slate-700 dark:text-slate-300",
  grad: "",
  chip: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  stat: "slate",
};
export const colorOf = () => NEUTRAL;
