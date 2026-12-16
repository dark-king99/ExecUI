/**
 * Tab titles and search descriptions for the public pages.
 *
 * vite.config.js writes them into one HTML file per page at build time, so
 * search engines get the right text without running the app. main.jsx uses the
 * titles while people move around inside it.
 */
export const DEFAULT_TITLE = "ExecUI";

export const PAGE_META = {
  "/": {
    title: "ExecUI (Executive UI): business software for every department",
    description: "ExecUI, short for Executive UI, brings CRM, marketing automation, network operations, business services and analytics together under one login.",
  },
  "/signup": {
    title: "Create your enterprise account | ExecUI",
    description: "Set up an ExecUI workspace for your organization. Every plan starts with a free trial, and no subscription fee is charged during the trial.",
  },
  "/privacy": {
    title: "Privacy Policy | ExecUI",
    description: "How ExecUI handles personal information for the organizations that subscribe to the platform and for the people who use it every day.",
  },
  "/terms": {
    title: "Terms of Service | ExecUI",
    description: "The terms for using ExecUI, including accounts, plans, trials, payment, customer data and the responsibilities of subscribing organizations.",
  },
  "/refunds": {
    title: "Refund Policy | ExecUI",
    description: "How free trials, subscription cancellations and refund requests work for ExecUI, and how to submit a refund request.",
  },
  "/acceptable-use": {
    title: "Acceptable Use Policy | ExecUI",
    description: "The rules for using ExecUI safely and lawfully, for organizations, administrators, employees and connected integrations.",
  },
  "/security": {
    title: "Security | ExecUI",
    description: "An overview of the security practices used to protect ExecUI and customer information.",
  },
};

export function titleFor(pathname) {
  if (pathname === "/home") return PAGE_META["/"].title;
  if (pathname === "/login") return "Sign in | ExecUI";
  return PAGE_META[pathname]?.title ?? DEFAULT_TITLE;
}
