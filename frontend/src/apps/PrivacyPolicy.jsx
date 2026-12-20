import AnimatedLogo from "../components/AnimatedLogo";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, ShieldCheck, Building2, Users, Lock, Database, Eye, ScrollText } from "lucide-react";
import Footer from "../components/Footer";
import PrivacyLabel from "../components/PrivacyLabel";

// Effective date — bump when the policy materially changes.
const EFFECTIVE_DATE = "December 20, 2026";
const CONTACT_EMAIL = "privacy@executiveui.com";

function Section({ id, title, icon: Icon, children }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="flex items-center gap-2.5 text-xl font-semibold text-slate-900 dark:text-slate-100">
        {Icon && (
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 dark:bg-indigo-500/10 dark:text-indigo-400 dark:ring-indigo-500/20">
            <Icon size={16} />
          </span>
        )}
        {title}
      </h2>
      <div className="prose-slate mt-4 space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {children}
      </div>
    </section>
  );
}

const TOC = [
  { id: "roles", label: "Who this covers & our roles" },
  { id: "label", label: "Privacy label" },
  { id: "collect", label: "Information we collect" },
  { id: "use", label: "How we use information" },
  { id: "ai", label: "How we use AI" },
  { id: "google", label: "Google account data" },
  { id: "isolation", label: "Multi-tenant data isolation" },
  { id: "sharing", label: "Sharing & subprocessors" },
  { id: "security", label: "How we protect data" },
  { id: "employees", label: "Employee privacy & monitoring" },
  { id: "retention", label: "Data retention" },
  { id: "rights", label: "Your rights & choices" },
  { id: "transfers", label: "International transfers" },
  { id: "cookies", label: "Cookies & local storage" },
  { id: "changes", label: "Changes & contact" },
];

export default function PrivacyPolicy() {
  const navigate = useNavigate();
  const { hash: anchor } = useLocation();

  // Honor #hash anchors when arriving from the footer links.
  useEffect(() => {
    const hash = anchor.slice(1);
    if (hash) {
      const el = document.getElementById(hash);
      if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } else {
      window.scrollTo(0, 0);
    }
  }, [anchor]);

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-white text-slate-900 dark:bg-[#0a0a0c] dark:text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-slate-200/70 bg-white/80 backdrop-blur-xl dark:border-white/10 dark:bg-[#0a0a0c]/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-4">
          <button
            onClick={() => navigate("/home")}
            className="flex items-center gap-2 text-sm font-medium text-slate-600 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
          >
            <ArrowLeft size={16} />
            Back to home
          </button>
          <button onClick={() => navigate("/home")} className="flex items-center transition-transform">
            <AnimatedLogo className="h-7" />
          </button>
        </div>
      </header>

      {/* Hero */}
      <div className="border-b border-slate-200 bg-slate-50/60 dark:border-white/10 dark:bg-white/[0.02]">
        <div className="mx-auto max-w-4xl px-6 py-14">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/20 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-600 dark:text-indigo-400">
            <ShieldCheck size={13} />
            Privacy at ExecUI
          </div>
          <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">Privacy Policy</h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            This policy explains how ExecUI handles personal information for the
            organizations that subscribe to the platform (<strong>enterprise
            customers</strong>) and for the people who use it every day
            (<strong>their employees and authorized users</strong>). We built the
            platform so that each organization's data is isolated from every
            other's by design.
          </p>
          <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">Effective {EFFECTIVE_DATE}</p>
        </div>
      </div>

      {/* Body */}
      <div className="mx-auto max-w-4xl px-6 py-12">
        {/* Table of contents */}
        <nav className="mb-12 rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/[0.03]">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">On this page</p>
          <ol className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {TOC.map((t, i) => (
              <li key={t.id}>
                <a
                  href={`#${t.id}`}
                  className="group inline-flex items-baseline gap-2 text-sm text-slate-600 transition hover:text-indigo-600 dark:text-slate-300 dark:hover:text-indigo-400"
                >
                  <span className="text-xs tabular-nums text-slate-300 dark:text-slate-600">{String(i + 1).padStart(2, "0")}</span>
                  {t.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="space-y-12">
          <Section id="roles" title="1. Who this covers & our roles" icon={Building2}>
            <p>
              ExecUI is a business-operations platform provided by SUL TECH to
              organizations on a subscription basis. In this policy, "ExecUI",
              "we" and "us" mean SUL TECH as the provider of ExecUI. This policy
              applies to two groups:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Enterprise customers</strong> — the organization (the
                "tenant") that creates an account, and its administrators who
                configure the workspace, invite users, and manage billing.
              </li>
              <li>
                <strong>Employees &amp; authorized users</strong> — the people an
                enterprise customer invites to use ExecUI on its behalf.
              </li>
            </ul>
            <p>
              For most of the information processed in the platform, your
              organization is the <strong>data controller</strong> — it decides
              what data goes into ExecUI and how it is used — and ExecUI acts as a{" "}
              <strong>data processor</strong> that handles that data on the
              organization's instructions under our customer agreement. For a
              limited set of data (account provisioning, billing, security logs,
              and running the service itself), ExecUI is the controller. A
              payment provider may separately act as controller, merchant of
              record, or seller for payment data, as described in its own
              privacy notice.
            </p>
            <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-slate-600 dark:text-slate-300">
              <strong>If you are an employee:</strong> your employer chose ExecUI
              and controls the workspace you use. Questions about what personal
              data your employer collects, why, and how long they keep it should
              be directed to your organization first — its own privacy notice and
              HR/IT policies govern your relationship with it.
            </p>
          </Section>

          <Section id="label" title="2. Privacy label" icon={ScrollText}>
            <p>
              A summary of the types of data ExecUI handles and the tools that
              analyze it. The sections below explain the details.
            </p>
            <PrivacyLabel />
          </Section>

          <Section id="collect" title="3. Information we collect" icon={Database}>
            <p>We collect the following categories of information:</p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Account &amp; identity</strong> — name, work email, employee ID, job title, department, role, and the organization you belong to.</li>
              <li><strong>Authentication &amp; security</strong> — hashed passwords (we never store them in plain text), multi-factor (TOTP) settings, active sessions, and login/audit events.</li>
              <li><strong>Content you create</strong> — records you enter into CRM, marketing, network, analytics and services modules; messages you send in the in-app directory and department channels; files you attach to entities.</li>
              <li><strong>Configuration &amp; integrations</strong> — connection settings and outbound API secrets you configure (secrets are encrypted at rest; see §9).</li>
              <li><strong>Billing</strong> — plan selection, billing status, transaction identifiers, and payment-provider responses. Payment-card details are collected and handled by the provider’s checkout, not stored by ExecUI.</li>
              <li><strong>Usage &amp; technical data</strong> — IP address, device/browser information, request logs, and product interactions used to operate, secure, and improve the service.</li>
            </ul>
            <p>
              <strong>Sensitive information.</strong> Organizations that use the
              HR and payroll features can store dates of birth, pay, tax and
              national ID numbers, bank account numbers, and leave records. Sick
              leave, or a reason given for leave, may reveal health information.
              Tax, national ID and bank account numbers are encrypted at rest.
              Your employer decides whether to collect this information and is
              responsible for having a legal basis for it. Industry templates
              can also hold records about people such as students, guests or
              policyholders. ExecUI does not collect biometric data and is not
              designed to meet health-privacy laws such as HIPAA, so medical
              information must not be stored unless SUL TECH has agreed in
              writing.
            </p>
          </Section>

          <Section id="use" title="4. How we use information" icon={Eye}>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>To provide the platform and its modules to your organization.</li>
              <li>To authenticate users, enforce role and department permissions, and keep accounts secure.</li>
              <li>To deliver in-app notifications and, where your organization has enabled it, transactional email through our email provider.</li>
              <li>To process subscriptions and payments.</li>
              <li>To monitor performance, prevent abuse and overload, debug issues, and maintain audit trails.</li>
              <li>To comply with legal obligations and enforce our agreements.</li>
            </ul>
            <p>
              We process this data to perform our contract with your organization,
              to pursue our legitimate interests in operating a secure and
              reliable service, and to meet legal obligations. We do not sell
              personal data.
            </p>
            <p>
              Some features use artificial intelligence. Section 5 explains
              which ones, what they receive, and their limits.
            </p>
            <p>
              <strong>Product analytics.</strong> SUL TECH uses PostHog to see
              general numbers: which pages are opened, what is clicked, how
              fast pages load, and what breaks. These events do not contain
              your name, email, account, role or organization, and record
              numbers are removed from page addresses. PostHog counts visitors
              with a code made from the date, IP address, browser and website.
              The code changes every day, so it cannot follow you from one day
              to the next. It also works out an approximate location from the
              IP address. Analytics does not run on customer portal or
              document-signing pages.
            </p>
            <p>
              <strong>Session recording.</strong> We do not record customers or
              website visitors. Only SUL TECH's own staff accounts are
              recorded, with text, form inputs and images masked.
            </p>
            <p>
              Server-side AI telemetry is limited to operational metadata such
              as model, token counts, latency, and request status; it does not
              include prompts or generated responses.
            </p>
            <p>
              <strong>Product updates.</strong> If you enter your email address
              under "Stay in the loop" on our website, we send a link to confirm
              it and, once you do, occasional updates about ExecUI. Every update
              has an unsubscribe link. Addresses that are never confirmed are
              deleted after about 30 days.
            </p>
          </Section>

          <Section id="ai" title="5. How we use AI" icon={Eye}>
            <p>
              <strong>ExecAI is an artificial intelligence system, not a
              person.</strong> It uses large language models, a type of machine
              learning, and it can act as an AI agent: it can look things up and
              make changes in ExecUI when a user asks it to.
            </p>
            <p><strong>Where we use AI</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>ExecAI assistant:</strong> answers questions, summarizes workspace data, and creates or updates records.</li>
              <li><strong>CRM assistant:</strong> answers questions about your pipeline.</li>
              <li><strong>Social replies:</strong> suggests draft replies to comments.</li>
            </ul>
            <p>
              Forecasts, scores and alerts elsewhere in ExecUI come from fixed
              formulas and rules, not machine learning. When no AI service is
              available, AI features may show a prewritten or rule-based answer.
            </p>
            <p><strong>What is sent, and to whom</strong></p>
            <p>
              Your request, recent messages in the conversation, and the
              workspace details needed to answer are sent to Groq, the company
              that runs the models for us. Before sending, we automatically
              remove text that looks like an email address, phone number, card
              number or US Social Security number. This is pattern matching, so
              it can miss some personal information, including names.
              ExecAI is not connected to HR or payroll records. Do not type
              confidential or sensitive information into AI features unless your
              organization allows it.
            </p>
            <p>
              ExecAI requests and answers are kept in your workspace history, and
              requests are kept in our server logs for security and
              troubleshooting, after the same automatic removal.
            </p>
            <p><strong>Training</strong></p>
            <p>
              SUL TECH does not use your workspace data to train AI models.
              Groq handles the data it receives under its own terms with us.
            </p>
            <p><strong>What ExecAI may do on its own</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>It can only do what the person asking is already allowed to do.</li>
              <li>Lower-risk changes can run right away. High-risk actions wait for another authorized person to approve them.</li>
              <li>Its actions are recorded, and administrators can pause it or limit what it may do.</li>
            </ul>
            <p><strong>Limits</strong></p>
            <p>
              AI can be wrong, incomplete or out of date. Check important
              answers before relying on them. ExecAI does not give legal, tax,
              medical or financial advice. Do not use it as the only basis for
              decisions about hiring, pay, discipline, dismissal, credit,
              housing, insurance or other decisions with legal or similarly
              serious effects on a person.
            </p>
          </Section>

          <Section id="google" title="6. Google account data" icon={Lock}>
            <p>
              You can choose to connect your Google account under{" "}
              <strong>Account → Connected accounts</strong>. Nobody else can
              connect it for you. When you do, Google asks you to approve the
              access below, and ExecUI uses it only for the purposes listed.
            </p>
            <p><strong>What we access</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Your email address</strong>, to show which account is connected.</li>
              <li><strong>Gmail, read-only</strong>, to match your email with your organization's CRM contacts and to answer your own questions in ExecAI.</li>
              <li><strong>Google Calendar, read-only</strong>, to record meetings with CRM contacts and to answer your own questions in ExecAI.</li>
              <li><strong>Google Drive file names and links</strong>, only if you turn on file search. We do not read the contents of your files.</li>
              <li><strong>Sending email</strong>, only when an administrator connects a shared support inbox, so help desk replies go out from that address.</li>
            </ul>
            <p><strong>How we use it</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Email:</strong> each new message is checked against your organization's CRM contacts. For messages with a known contact, we save the subject and a snippet of up to 200 characters as CRM activity. We do not store message bodies. Other messages are not stored.</li>
              <li><strong>Calendar:</strong> events that include a CRM contact are saved as CRM meetings with the event title, time and contact.</li>
              <li><strong>ExecAI:</strong> when you ask, ExecAI can search your own email, calendar and file names. It never reads a colleague's account, and it cannot send, delete, reply to or accept anything. The results it finds are sent to the AI service described in §5 only to answer your question.</li>
              <li><strong>Support inbox:</strong> new messages to the connected address, including their text, become help desk tickets, and replies are sent from that address.</li>
            </ul>
            <p>
              CRM activity, meetings and tickets created this way become part of
              your organization's workspace. Colleagues can see them according
              to the roles and permissions your administrators set.
            </p>
            <p><strong>What we do not do</strong></p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>We do not sell Google user data or use it for advertising.</li>
              <li>We do not use Google user data to develop, improve or train generalized AI or machine-learning models.</li>
              <li>We do not transfer it to others except as needed to provide the features above, to comply with law, or as part of a merger or acquisition.</li>
              <li>No person at SUL TECH reads your Google data unless you ask us to, it is needed for security or to comply with law, or it has been aggregated and anonymized for internal operations.</li>
            </ul>
            <p>
              ExecUI's use and transfer of information received from Google APIs
              to any other app will adhere to the{" "}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400"
              >
                Google API Services User Data Policy
              </a>
              , including the Limited Use requirements.
            </p>
            <p><strong>Storage and removing access</strong></p>
            <p>
              The access tokens Google gives us are encrypted before they are
              stored and are never sent to your browser. You can disconnect at
              any time under <strong>Account → Connected accounts</strong>. We
              then revoke our access with Google and delete the tokens. You can
              also remove access from your Google account at{" "}
              <a
                href="https://myaccount.google.com/permissions"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400"
              >
                myaccount.google.com/permissions
              </a>
              . CRM activity, meetings and tickets already created stay in your
              organization's workspace and follow its retention (§11). Your
              administrator can delete them, or you can ask us at the address
              in §15.
            </p>
          </Section>

          <Section id="isolation" title="7. Multi-tenant data isolation" icon={Lock}>
            <p>
              ExecUI is multi-tenant: many organizations use the same platform,
              with workspace data <strong>logically separated through tenant and permission controls</strong>.
              Records are associated with an organization ("tenant"), and the
              application uses tenant-scoped access controls to limit users to
              authorized workspace data. We apply role and permission checks
              throughout the service. No software design can eliminate every
              risk, so we also maintain security safeguards and audit relevant
              administrative activity.
            </p>
            <p>
              Within an organization, access is further limited by{" "}
              <strong>role and department permissions</strong>. For example,
              network-operations tooling and administrative areas (user
              management, roles, billing, integration secrets, organization-wide
              communications) are restricted to authorized administrators.
            </p>
          </Section>

          <Section id="sharing" title="8. Sharing & subprocessors" icon={Users}>
            <p>
              We do not sell personal data. We share information only in these
              cases:
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Within your organization</strong> — with other authorized users, according to role and department permissions your administrators configure.</li>
              <li><strong>Service providers</strong> that help us run the platform, as applicable:
                <ul className="mt-1.5 list-[circle] space-y-1 pl-5">
                  <li>Cloud hosting and database infrastructure.</li>
                  <li>The payment provider identified at checkout (which may be Paddle, Dodo Payments, PayPro Global, or another provider). Depending on the transaction, that provider may act as a payment processor, merchant of record, or seller, and may process information under its own privacy notice and terms.</li>
                  <li>Transactional email and other integrations when enabled for the service or selected by your organization.</li>
                  <li>Product analytics and diagnostics (PostHog), which receives general usage numbers without account or organization details.</li>
                </ul>
              </li>
              <li><strong>Legal &amp; safety</strong> — when required by law, to enforce our terms, or to protect the rights and safety of users and the public.</li>
              <li><strong>Business transfers</strong> — in connection with a merger, acquisition, or sale of assets, subject to this policy.</li>
            </ul>
          </Section>

          <Section id="security" title="9. How we protect data" icon={ShieldCheck}>
            <p>We apply layered technical and organizational safeguards, including:</p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Tenant isolation</strong> enforced on every database query (see §7).</li>
              <li><strong>Encryption in transit</strong> (HTTPS/TLS) and <strong>encryption at rest</strong> for sensitive secrets such as stored integration API keys.</li>
              <li><strong>Password hashing</strong> and optional <strong>multi-factor authentication (TOTP)</strong>.</li>
              <li><strong>Zero-trust access checks</strong>: the account, session and current role are checked on each signed-in request, as described in our Security Policy.</li>
              <li><strong>Role- and department-based access control</strong> across the application.</li>
              <li><strong>Input validation and abuse protection</strong> — request validation, rate limiting, overload shedding, and request timeouts to keep the service available and resistant to attack.</li>
              <li><strong>Audit logging</strong> of security-relevant and administrative actions.</li>
            </ul>
            <p>
              No system can be guaranteed perfectly secure, but we work
              continuously to protect your data and to respond promptly to any
              incident in line with our obligations.
            </p>
          </Section>

          <Section id="employees" title="10. Employee privacy & workplace monitoring" icon={Users}>
            <p>
              ExecUI includes features that record activity for security,
              accountability, and operations — for example <strong>audit logs</strong>{" "}
              of administrative actions, <strong>session lists</strong>, and message
              history within the workspace. Your organization's administrators may
              be able to see this information as part of running the platform.
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>In-app messages and department communications are business records within your organization's workspace and are visible according to role and department permissions. <strong>They stay in the app and are not sent to your personal email.</strong></li>
              <li>Content you create in the platform belongs to your organization's workspace, not to your personal account.</li>
              <li>Administrators can invite, update, deactivate, or remove user accounts, and can manage the roles and permissions attached to them.</li>
            </ul>
            <p>
              How your employer uses these capabilities — and any monitoring it
              performs — is governed by <strong>your organization's own policies
              and applicable employment law</strong>, not by ExecUI. If you are an
              employee with questions or requests about your personal data, please
              contact your organization; we will support them in responding.
            </p>
          </Section>

          <Section id="retention" title="11. Data retention">
            <p>
              We retain personal data for as long as your organization maintains
              its account and as needed to provide the service, then delete or
              anonymize it within a reasonable period, unless a longer period is
              required for legal, tax, security, or dispute-resolution purposes.
              Your organization controls much of its own data lifecycle and may
              delete records within the platform. On account termination, we
              handle data in accordance with our customer agreement.
            </p>
          </Section>

          <Section id="rights" title="12. Your rights & choices">
            <p>
              Depending on where you live, you may have rights to access, correct,
              delete, port, or restrict the processing of your personal data, and
              to object to certain processing.
            </p>
            <ul className="list-disc space-y-1.5 pl-5">
              <li><strong>Employees &amp; authorized users:</strong> because your organization controls the workspace data, please direct these requests to your organization first. We will assist them in fulfilling valid requests.</li>
              <li><strong>Enterprise administrators:</strong> you can exercise rights over account-level data ExecUI controls by contacting us at the address below.</li>
            </ul>
            <p>You can also manage your profile, security settings, sessions, and notification preferences directly in your account.</p>
          </Section>

          <Section id="transfers" title="13. International transfers">
            <p>
              ExecUI and its subprocessors may process data in countries other
              than where you are located. Where we transfer personal data across
              borders, we use safeguards required by applicable law and
              agreements that apply to the relevant service provider. The
              payment provider may process payment and transaction data in
              accordance with its own terms and privacy notice.
            </p>
          </Section>

          <Section id="cookies" title="14. Cookies & local storage">
            <p>
              ExecUI uses essential browser storage (such as your authentication
              token and interface preferences) to keep you signed in and to make
              the app work. These are necessary for the service to function.
              Our analytics does not set cookies or store anything on your
              device, except for SUL TECH's own staff accounts. It stays off if
              your browser sends a "Do Not Track" signal. We do
              not use the platform for third-party advertising tracking.
            </p>
          </Section>

          <Section id="changes" title="15. Changes & contact">
            <p>
              We may update this policy from time to time. When we make material
              changes, we will update the effective date above and, where
              appropriate, notify enterprise administrators. Continued use of the
              platform after an update means you accept the revised policy.
            </p>
            <p>
              Questions about this policy or your data can be sent to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400">
                {CONTACT_EMAIL}
              </a>
              . If you are an employee, please contact your organization's
              administrator or its own privacy/IT team first.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                onClick={() => navigate("/overview")}
                className="group inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition dark:bg-white dark:text-slate-900"
              >
                Go to your workspace
                <ArrowUpRight size={15} className="transition-transform group-hover:translate-x-0.5 group-" />
              </button>
              <button
                onClick={() => navigate("/home")}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/5"
              >
                Back to home
              </button>
            </div>
          </Section>
        </div>
      </div>

      <Footer />
    </div>
  );
}
