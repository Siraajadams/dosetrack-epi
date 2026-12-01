import type { Metadata } from "next";

const EPI_SCHEDULE_SOURCE = "https://www.health.gov.za/wp-content/uploads/2026/10/Primary-Healthcare-Chapter-13-Immunisation-with-supporting-NEMLC-Report-13-October-2026.pdf";
const SA_ZONE = "Africa/Johannesburg";
function parseDateOnly(value:string):Date|null {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const d=new Date(value+"T00:00:00Z");
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?d:null;
}
function addCalendarDate(value:string,days=0,months=0):string {
 const d=parseDateOnly(value);if(!d)return "";
 const target=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+months,1));
 const end=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(d.getUTCDate(),end)+days);
 return target.toISOString().slice(0,10);
}
type RoutineDose = {icn:string;dose:number;name:string};
type RoutineVisit = {label:string;days?:number;months?:number;doses:RoutineDose[]};
const routineVisits:RoutineVisit[]=[
 {label:"Birth",days:0,doses:[{icn:"3201252",dose:1,name:"BCG"},{icn:"3203131",dose:0,name:"OPV 0"}]},
 {label:"6 weeks",days:42,doses:[{icn:"3203131",dose:1,name:"OPV 1"},{icn:"3200868",dose:1,name:"Rotavirus 1"},{icn:"3203174",dose:1,name:"Hexavalent 1"},{icn:"3201783",dose:1,name:"PCV 1"}]},
 {label:"10 weeks",days:70,doses:[{icn:"3203174",dose:2,name:"Hexavalent 2"}]},
 {label:"14 weeks",days:98,doses:[{icn:"3200868",dose:2,name:"Rotavirus 2"},{icn:"3203174",dose:3,name:"Hexavalent 3"},{icn:"3201783",dose:2,name:"PCV 2"}]},
 // The catalogue currently labels ICN 3203220 as measles only. Do not equate it to MR.
 {label:"6 months",months:6,doses:[{icn:"",dose:1,name:"Measles/rubella 1"}]},
 {label:"9 months",months:9,doses:[{icn:"3201783",dose:3,name:"PCV 3"}]},
 {label:"12 months",months:12,doses:[{icn:"",dose:2,name:"Measles/rubella 2"}]},
 {label:"18 months",months:18,doses:[{icn:"3203174",dose:4,name:"Hexavalent 4"}]},
 {label:"6 years",months:72,doses:[{icn:"3201333",dose:1,name:"Tdap"}]},
 {label:"12 years",months:144,doses:[{icn:"3201333",dose:2,name:"Tdap"}]}
];

type VerifiedDose = { icn: string; dose: number; administeredOn: string };
type DoseStatus = "upcoming" | "due" | "orange" | "red" | "recorded" | "review";

function localDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SA_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function formatDate(value: string) {
  const date = parseDateOnly(value);
  return date ? new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", day: "numeric", month: "short", year: "numeric",
  }).format(date) : "—";
}

function buildRthSchedule(dob: string, asOf: string, records: readonly VerifiedDose[]) {
  const today = parseDateOnly(asOf);
  if (!today || !parseDateOnly(dob) || dob > asOf) return [];

  const recorded = new Map<string, string>();
  for (const record of records) {
    if (!record.icn || !parseDateOnly(record.administeredOn) ||
        record.administeredOn < dob || record.administeredOn > asOf) continue;
    const key = `${record.icn}:${record.dose}`;
    const previous = recorded.get(key);
    if (!previous || record.administeredOn < previous) recorded.set(key, record.administeredOn);
  }

  return routineVisits.flatMap(visit => {
    const dueOn = addCalendarDate(dob, visit.days, visit.months);
    const daysLate = (today.getTime() - Date.parse(dueOn)) / 86_400_000;
    return visit.doses.map(dose => {
      const administeredOn = recorded.get(`${dose.icn}:${dose.dose}`);
      let status: DoseStatus;
      if (administeredOn) status = "recorded";
      else if (!dose.icn && daysLate >= 0) status = "review";
      else if (daysLate < 0) status = "upcoming";
      else if (daysLate === 0) status = "due";
      else if (daysLate <= 90) status = "orange";
      else status = "red";
      return { ...dose, age: visit.label, dueOn, administeredOn, daysLate, status };
    });
  });
}

const styles = {
  badge: "rth-badge",
  card: "rth-card",
  due: "rth-due",
  header: "rth-header",
  legend: "rth-legend",
  main: "rth-main",
  orange: "rth-orange",
  recorded: "rth-recorded",
  red: "rth-red",
  review: "rth-review",
  table: "rth-table",
  tableWrap: "rth-tableWrap",
  upcoming: "rth-upcoming",
};

const pageCss = `
.rth-main { max-width: 1080px; margin: auto; padding: clamp(16px, 4vw, 48px); color: #183646; }
.rth-header { padding: clamp(16px, 4vw, 32px); border-radius: 16px; background: #105f67; color: white; }
.rth-header h1 { margin: 8px 0; }
.rth-header p { margin: 0; }
.rth-card { margin-top: 18px; background: white; border: 1px solid #dce7e9; border-radius: 16px; padding: clamp(14px, 3vw, 24px); }
.rth-card h2 { margin-top: 0; }
.rth-legend { list-style: none; padding: 0; display: flex; gap: 8px; flex-wrap: wrap; }
.rth-legend li, .rth-badge { display: inline-block; padding: 5px 10px; border-radius: 12px; font-size: .9rem; font-weight: 650; }
.rth-upcoming, .rth-due { background: #dcf4e6; color: #175e39; }
.rth-orange { background: #ffead1; color: #85460a; }
.rth-red { background: #fce1e4; color: #912438; }
.rth-recorded { background: #e0ecff; color: #244975; }
.rth-review { background: #edf1f4; color: #344451; }
.rth-tableWrap { overflow-x: auto; }
.rth-table { width: 100%; border-collapse: collapse; text-align: left; }
.rth-table th, .rth-table td { padding: 12px; border-bottom: 1px solid #e5ecee; }
.rth-table thead { background: #f0f6f7; }
.rth-table td { white-space: nowrap; }
`;

export const metadata: Metadata = { title: "Road to Health | DoseTrack EPI" };
export const dynamic = "force-dynamic";

const demoChild = { name: "Amara M.", dob: "2025-05-12" };
const demoRecords: VerifiedDose[] = [
  { icn: "3201252", dose: 1, administeredOn: "2025-05-12" },
  { icn: "3203131", dose: 0, administeredOn: "2025-05-12" },
  { icn: "3203174", dose: 1, administeredOn: "2025-06-23" },
];

const labels = {
  upcoming: "Upcoming",
  due: "Due today",
  orange: "Overdue",
  red: "Overdue",
  recorded: "Recorded",
  review: "Verify with clinic",
};

export default function RoadToHealthPage() {
  const today = localDate();
  const schedule = buildRthSchedule(demoChild.dob, today, demoRecords);

  return (
    <main className={styles.main}>
      <style>{pageCss}</style>
      <header className={styles.header}>
        <p>DoseTrack EPI · Digital booklet</p>
        <h1>Road to Health</h1>
        <p>{demoChild.name} · Fictional child · Born {formatDate(demoChild.dob)}</p>
      </header>
      <section className={styles.card} aria-labelledby="immunisations">
        <h2 id="immunisations">Immunisations</h2>
        <p>Estimated due dates use the child’s date of birth and the first age of any scheduled range.</p>
        <ul className={styles.legend} aria-label="Status key">
          <li className={styles.upcoming}>Upcoming or due today</li>
          <li className={styles.orange}>1–90 days overdue</li>
          <li className={styles.red}>More than 90 days overdue</li>
          <li className={styles.recorded}>Administration recorded</li>
        </ul>
        <div className={styles.tableWrap} role="region" aria-label="Immunisation schedule" tabIndex={0}>
          <table className={styles.table}>
            <thead><tr>
              <th scope="col">Vaccine / dose</th>
              <th scope="col">Scheduled age</th>
              <th scope="col">Estimated due date</th>
              <th scope="col">Date given</th>
              <th scope="col">Status</th>
            </tr></thead>
            <tbody>{schedule.map(item => (
              <tr key={item.name + item.age}>
                <th scope="row">{item.name}</th>
                <td>{item.age}</td>
                <td>{formatDate(item.dueOn)}</td>
                <td>{item.administeredOn ? formatDate(item.administeredOn) : "—"}</td>
                <td><span className={`${styles.badge} ${styles[item.status]}`}>
                  {item.status === "orange" || item.status === "red"
                    ? `${item.daysLate} ${item.daysLate === 1 ? "day" : "days"} overdue`
                    : labels[item.status]}
                </span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p>Overdue means there is no matched administration in the booklet. Ask your clinic to confirm missing records and catch-up timing.</p>
        <p>Demo records as of {formatDate(today)}. Doses without a verified product mapping are marked for clinic review once due.</p>
        <a href={EPI_SCHEDULE_SOURCE}>Reference used by the DoseTrack EPI appointment planner</a>
      </section>
    </main>
  );
}
