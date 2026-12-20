import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Menu } from "lucide-react";
import Sidebar from "./sidebars/Sidebar";
import NetworkSidebar from "./sidebars/NetworkSidebar";
import MarketingSidebar from "./sidebars/MarketingSidebar";
import CrmSidebar from "./sidebars/CrmSidebar";
import AnalyticsSidebar from "./sidebars/AnalyticsSidebar";
import AccountSidebar from "./sidebars/AccountSidebar";
import ServiceSidebar from "./sidebars/ServiceSidebar";

const OPEN = "sidebar:open";

/** Opens the menu on a phone. On wider screens the menu is always there. */
export function MenuButton() {
  return (
    <button type="button" aria-label="Open menu" onClick={() => window.dispatchEvent(new CustomEvent(OPEN))}
      className="shrink-0 rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 md:hidden">
      <Menu size={18} />
    </button>
  );
}

function SectionSidebar({ pathname }) {
  const section = pathname.split("/")[1];

  if (section === "network")   return <NetworkSidebar />;
  if (section === "crm")       return <CrmSidebar />;
  if (section === "marketing") return <MarketingSidebar />;
  if (section === "analytics") return <AnalyticsSidebar />;
  if (section === "account")   return <AccountSidebar />;
  if (section === "services")  return <ServiceSidebar />;
  return <Sidebar />;
}

/** The menu of the current section: beside the page, or over it on a phone. */
export default function SidebarInset() {
  const { pathname } = useLocation();
  const [openAt, setOpenAt] = useState(null); // the page it was opened on, so moving on closes it
  const open = openAt === pathname;

  useEffect(() => {
    const show = () => setOpenAt(pathname);
    const onKey = (e) => { if (e.key === "Escape") setOpenAt(null); };
    window.addEventListener(OPEN, show);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(OPEN, show); window.removeEventListener("keydown", onKey); };
  }, [pathname]);

  return (
    <div className={open ? "fixed inset-0 z-[60] flex md:contents" : "hidden md:contents"}>
      <SectionSidebar pathname={pathname} />
      {open && <button type="button" aria-label="Close menu" onClick={() => setOpenAt(null)} className="flex-1 bg-slate-950/40 md:hidden" />}
    </div>
  );
}
