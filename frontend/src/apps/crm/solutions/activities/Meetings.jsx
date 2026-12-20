import { useState } from "react";
import { CalendarClock, Plus, Video, User, Pencil } from "lucide-react";
import StatusBadge from "../../../../components/ui/StatusBadge";
import { useToast } from "../../../../components/ui/Toast";
import { useApi } from "../../../../hooks/useApi";
import useAction from "../../../../hooks/useAction";
import { crm, connections } from "../../../../services/api";
import { useUser } from "../../../../context/UserContext";
import { SolutionShell, MetricGrid, Section, Loading, Modal, Field, TextInput, PrimaryBtn, GhostBtn, RowBtn, SelectInput, fmtNum } from "../../components/crm-ui";

const when = (d) => (d ? new Date(d).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "No date");
/** A stored time as the browser's own "2027-03-31T10:00" for the date field. */
const localInput = (d) => { if (!d) return ""; const x = new Date(d); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const STATUS_VARIANT = { scheduled: "info", completed: "success", cancelled: "danger" };

function MeetingDialog({ meeting, onClose }) {
  const { run, busy } = useAction();
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => ({ title: meeting?.title ?? "", scheduledAt: localInput(meeting?.scheduledAt), status: meeting?.status ?? "scheduled" }));
  const set = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    if (!form.title.trim()) return setError("Give the meeting a title.");
    if (!form.scheduledAt) return setError("Choose a date and time.");
    // The time as typed is local; send the moment it stands for.
    const body = { title: form.title.trim(), scheduledAt: new Date(form.scheduledAt).toISOString(), ...(meeting ? { status: form.status } : {}) };
    if (await run(() => (meeting ? crm.meetings.update(meeting.id, body) : crm.meetings.create(body)), meeting ? "Meeting updated" : "Meeting scheduled")) onClose();
  };
  return (
    <Modal title={meeting ? "Edit meeting" : "Schedule a meeting"} onClose={onClose} dismissOnOutside={false}
      footer={<><GhostBtn onClick={onClose}>Cancel</GhostBtn><PrimaryBtn disabled={busy} onClick={save}>{busy ? "Saving…" : meeting ? "Save" : "Schedule"}</PrimaryBtn></>}>
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded-lg">{error}</p>}
      <Field label="Title"><TextInput value={form.title} onChange={set("title")} placeholder="Discovery call with Acme Corp" /></Field>
      <Field label="Date and time"><TextInput type="datetime-local" value={form.scheduledAt} onChange={set("scheduledAt")} /></Field>
      {meeting && <Field label="Status"><SelectInput value={form.status} onChange={set("status")}><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></SelectInput></Field>}
      {meeting?.meetingUrl && <p className="text-xs text-slate-500">The Zoom meeting keeps its original time. If you move or cancel this one, change it in Zoom too.</p>}
    </Modal>
  );
}

export default function Meetings() {
  const toast = useToast();
  const { run } = useAction();
  const [dialog, setDialog] = useState(null); // { meeting } to edit, {} for a new one
  const { data: meetings, loading, refetch } = useApi(() => crm.meetings.list(), [], { pollingInterval: 60000 });

  const { user } = useUser();
  const [zooming, setZooming] = useState(null);
  // Creates the meeting in the signed-in person's own Zoom; the server explains
  // if Zoom isn't connected.
  const addZoom = async (m) => {
    setZooming(m.id);
    try { await connections.zoom.createMeeting(m.id); toast({ message: "Zoom meeting created", type: "success" }); refetch(); }
    catch (e) { toast({ message: e.message, type: "error" }); }
    finally { setZooming(null); }
  };

  const all = meetings ?? [];
  const upcoming = all.filter((m) => m.status === "scheduled");
  const metrics = [
    { label: "Meetings", value: fmtNum(all.length), icon: CalendarClock, color: "indigo" },
    { label: "Scheduled", value: fmtNum(upcoming.length), icon: Video, color: "emerald" },
    { label: "Completed", value: fmtNum(all.filter((m) => m.status === "completed").length), icon: CalendarClock, color: "sky" },
  ];

  return (
    <SolutionShell solutionId="activities" title="Meetings" subtitle="Scheduled calls and meetings with your prospects"
      actions={<PrimaryBtn onClick={() => setDialog({})}><Plus size={15} /> Schedule</PrimaryBtn>}>
      {dialog && <MeetingDialog meeting={dialog.meeting} onClose={() => setDialog(null)} />}

      <MetricGrid items={metrics} cols={3} loading={loading && all.length === 0} />

      <Section title="Upcoming & Recent" icon={CalendarClock} pad={false}>
        {loading && all.length === 0 ? <Loading table /> : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {all.length === 0 ? <div className="py-10 text-center text-sm text-slate-400">No meetings scheduled.</div> : all.map((m) => (
              <div key={m.id} className="px-5 py-3 flex items-center gap-3">
                <div className="h-9 w-9 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 flex items-center justify-center shrink-0"><CalendarClock size={16} className="text-indigo-600 dark:text-indigo-400" /></div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{m.title}</div>
                  <div className="text-xs text-slate-400 flex items-center gap-2">
                    <span>{when(m.scheduledAt)}</span>
                    {m.owner && <span className="inline-flex items-center gap-1"><User size={11} />{m.owner}</span>}
                  </div>
                </div>
                {m.meetingUrl ? (
                  <a href={m.meetingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 dark:bg-sky-500/10 dark:text-sky-300">
                    <Video size={12} /> Join
                  </a>
                ) : m.status === "scheduled" && m.ownerId === (user?.id ?? user?.userId) && (
                  <button type="button" disabled={zooming === m.id} onClick={() => addZoom(m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:border-sky-400 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300">
                    <Video size={12} /> {zooming === m.id ? "Creating…" : "Add Zoom"}
                  </button>
                )}
                {m.status === "scheduled" && new Date(m.scheduledAt) < new Date() && (
                  <button type="button" onClick={() => run(() => crm.meetings.update(m.id, { status: "completed" }), "Marked as held")} className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-300">Mark as held</button>
                )}
                <StatusBadge label={m.status} variant={STATUS_VARIANT[m.status] ?? "neutral"} />
                <RowBtn icon={Pencil} label={`Edit ${m.title}`} onClick={() => setDialog({ meeting: m })} />
              </div>
            ))}
          </div>
        )}
      </Section>
    </SolutionShell>
  );
}
