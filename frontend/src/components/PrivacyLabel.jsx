/**
 * Privacy label — every kind of data ExecUI handles, at a glance, plus the
 * tools that analyse it. Shown on the Privacy Policy (#label).
 *
 * This is a public statement: when a feature starts collecting something new or
 * a new outside service is added, update it in the same change.
 */
const DATA_TYPES = [
  { type: "Contact details", what: "Name, email, phone, job title, department, profile photo, company and country", why: "Accounts and directory", ai: "Possible" },
  { type: "Sign-in and security", what: "Hashed password, encrypted two-factor secret, sessions, IP address, browser and activity history", why: "Security and audit", ai: "No" },
  { type: "Customer records", what: "Contacts, deals, tasks, notes, support tickets and contracts", why: "CRM and help desk", ai: "Possible" },
  { type: "Business and finance records", what: "Income, expenses, investments, tax plans, goals, projects, team tasks and procedures", why: "Business services and reporting", ai: "Possible" },
  { type: "Industry records", what: "Records for your organization's industry, such as guests, students, donors or policyholders", why: "Industry templates", ai: "No", sensitive: true },
  { type: "Marketing activity", what: "Mailing lists, consent, and emails delivered, opened, clicked or unsubscribed", why: "Campaigns and reporting", ai: "Possible" },
  { type: "Social media", what: "Posts, and the names, handles and comments of people who engage with connected accounts", why: "Social publishing and replies", ai: "Possible" },
  { type: "Employment", what: "Hire and end dates, manager, date of birth, emergency contact, working hours, and leave (including sick leave) with any reason given", why: "HR", ai: "No", sensitive: true },
  { type: "Employee activity", what: "Sections visited, records created or updated, and the points and rankings based on them", why: "Rewards and recognition", ai: "No" },
  { type: "Pay and identity numbers", what: "Salary, payslips, tax ID, national ID and bank account number", why: "Payroll", ai: "No", sensitive: true },
  { type: "Messages and files", what: "Direct and channel messages, attachments and documents", why: "Collaboration", ai: "No" },
  { type: "Electronic signatures", what: "Signer's name, email, typed signature, consent, IP address, browser and time", why: "Proof of signing", ai: "No" },
  { type: "Connected accounts", what: "Email subjects and snippets, calendar events and file names from accounts people connect", why: "CRM history and ExecAI answers", ai: "When asked" },
  { type: "Network data", what: "Device names, IP addresses, traffic between addresses, alerts and configuration backups", why: "Network monitoring", ai: "Possible" },
  { type: "ExecAI activity", what: "Requests, answers, steps taken and approvals", why: "Answers, audit and troubleshooting", ai: "Yes" },
  { type: "Billing", what: "Plan, subscription status, transaction numbers and refund requests", why: "Subscriptions", ai: "No" },
  { type: "Product usage", what: "Pages viewed, clicks, errors, speed, device, campaign tags and approximate location. General numbers, not linked to you or your organization", why: "Improving and fixing ExecUI", ai: "No" },
  { type: "Newsletter", what: "Email address, and when you confirmed or unsubscribed", why: "Product updates you asked for", ai: "No" },
  { type: "Help center visitors", what: "Email address, tickets, article feedback, IP address and browser", why: "Customer support", ai: "Possible" },
];

const TOOLS = [
  { name: "PostHog (United States)", does: "General usage numbers, error and performance monitoring. Records sessions of SUL TECH staff accounts only", gets: "Usage data without names, account IDs or organization IDs" },
  { name: "Groq", does: "Runs the language models behind ExecAI and AI-drafted text", gets: "Your request and the workspace details needed to answer it" },
  { name: "ExecUI's own reports", does: "Dashboards, forecasts, scores and alerts calculated inside ExecUI with fixed formulas, not machine learning", gets: "Workspace data; nothing is sent elsewhere" },
  { name: "Resend", does: "Delivers email, reports deliveries, opens and clicks, and holds our newsletter list", gets: "Recipient address and message" },
  { name: "Dodo Payments", does: "Checkout, payments, tax and fraud checks", gets: "Billing contact and payment details" },
  { name: "Railway and Cloudflare", does: "Hosting, databases, domain, email forwarding and content delivery", gets: "Data stored in or sent through ExecUI" },
  { name: "Google Fonts", does: "Supplies the typefaces on our pages", gets: "IP address and browser" },
  { name: "Services your organization connects", does: "Google, Microsoft, Slack, Zoom, social networks and others, only once connected", gets: "What the connected feature needs" },
];

const th = "px-3 py-2 text-left text-xs font-semibold text-slate-500 dark:text-slate-400";
const td = "px-3 py-2.5 align-top";

function Table({ caption, head, children }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-left text-sm font-semibold text-slate-900 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-100">{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 border-t border-slate-200 dark:divide-white/5 dark:border-white/10">{children}</tbody>
      </table>
    </div>
  );
}

export default function PrivacyLabel() {
  return (
    <div className="space-y-5">
      <dl className="grid gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-2 dark:border-white/10 dark:bg-white/10">
        {[
          ["Sold to anyone", "No"],
          ["Used for third-party advertising", "No"],
          ["Used by us to train AI models", "No"],
          ["Customer sessions recorded", "No"],
          ["Analytics cookies", "None"],
          ["Account and workspace data linked to you", "Yes"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 bg-white px-3 py-2.5 dark:bg-[#0a0a0c]">
            <dt>{k}</dt><dd className="text-right font-semibold text-slate-900 dark:text-slate-100">{v}</dd>
          </div>
        ))}
      </dl>

      <Table caption="Data ExecUI handles" head={["Data type", "What it includes", "Why", "Sent to AI"]}>
        {DATA_TYPES.map((d) => (
          <tr key={d.type}>
            <th scope="row" className={`${td} text-left font-medium text-slate-900 dark:text-slate-100`}>
              {d.type}{d.sensitive && <span className="block text-xs font-normal text-amber-700 dark:text-amber-400">Sensitive</span>}
            </th>
            <td className={td}>{d.what}</td><td className={td}>{d.why}</td><td className={td}>{d.ai}</td>
          </tr>
        ))}
      </Table>
      <p className="text-xs">
        What we hold about you depends on the features your organization uses. "Possible" means it can be sent if your
        request to an AI feature involves it. "No" means no AI feature is connected to that data, but anything you type
        into ExecAI yourself is sent.
      </p>

      <Table caption="Analysis tools and services" head={["Tool", "What it does", "What it receives"]}>
        {TOOLS.map((t) => (
          <tr key={t.name}>
            <th scope="row" className={`${td} text-left font-medium text-slate-900 dark:text-slate-100`}>{t.name}</th>
            <td className={td}>{t.does}</td><td className={td}>{t.gets}</td>
          </tr>
        ))}
      </Table>
      <p className="text-xs">
        We do not collect precise GPS location, fingerprints, face or voice data, or full payment card numbers.
      </p>
    </div>
  );
}
