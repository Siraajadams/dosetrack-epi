"use client";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabase";

type Row = Record<string, any>;
type Module = "home" | "register" | "patients" | "administer" | "appointments" | "receive" | "balance" | "vials" | "waste" | "reorder" | "transfer" | "cold" | "kess";
const clinical = [["register","👶","Register Patient","Register patients and caregivers"],["patients","🔍","Search Patients","Find patients and immunisation records"],["administer","💉","Administer Vaccine","Record vaccine administration"],["appointments","📅","Appointments","Manage immunisation follow-up visits"]] as const;
const inventory = [["receive","📦","Stock Received","Receive vaccines and consumables"],["balance","📊","Stock Balance","View available stock and batch balances"],["vials","🧪","Open Vials","Manage multi-dose vaccine vials"],["waste","🗑️","Stock Wastage","Record unopened stock wastage"],["reorder","📋","Stock Reorder","Prepare vaccine stock orders"],["transfer","🔄","Stock Transfers","Request, dispatch and receive inter-clinic stock"],["cold","🌡️","Cold Chain","Record storage temperatures"],["kess","📈","KESS Reporting","Monthly usage and stock reconciliation"]] as const;
const modules = [...clinical,...inventory];
const today = () => {
 const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Johannesburg",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const part = (name:string) => parts.find(p=>p.type===name)?.value || "";
 return `${part("year")}-${part("month")}-${part("day")}`;
};
// Routine appointment planner only, not a clinical eligibility or catch-up engine.
// NDoH PHC STG/EML Chapter 13, section 13.2 (13 October 2026).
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
function readableDate(value:unknown):string {
 const s=String(value??"");
 const dateOnly=parseDateOnly(s);
 if(dateOnly)return new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).format(dateOnly);
 // PostgREST timestamps include an explicit timezone; preserve absolute instant.
 if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)){
  const d=new Date(s);if(Number.isFinite(d.getTime())){
   const p=new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:SA_ZONE}).formatToParts(d);
   const part=(key:string)=>p.find(x=>x.type===key)?.value||"";
   return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")}`;
  }
 }
 return s||"—";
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
type FollowUp = {date?:string;visit?:string;due?:string;message:string;nextSame?:string};
function routineFollowUp(dob:string,product:Row|undefined,doseText:string,history:Row[],historyReady:boolean,asOf=today()):FollowUp {
 if(!parseDateOnly(dob)||!parseDateOnly(asOf)||dob>asOf)return {message:"Valid date of birth required. Enter a clinician-selected date."};
 if(!product||doseText===""||!/^\d+$/.test(doseText))return {message:"Select the vaccine and enter its dose number to calculate a routine follow-up."};
 if(!historyReady)return {message:"Patient history must load before a suggestion can be calculated."};
 const icn=str(product.icn),dose=Number(doseText);
 if(product.active!==true)return {message:"Clinical activation pending. No automatic appointment suggestion."};
 if(icn==="3203220")return {message:"Measles-only catalogue entry: verify the supplied product and its correspondence to the national MR schedule before suggesting dates."};
 const idx=routineVisits.findIndex(v=>v.doses.some(d=>d.icn===icn&&d.icn!==""&&d.dose===dose));
 if(idx<0)return {message:"Dose or product not mapped to the routine childhood schedule. Review the protocol and select a date manually."};
 const visits=routineVisits.map(v=>({...v,date:addCalendarDate(dob,v.days||0,v.months||0)}));
 const current=visits[idx],next=visits[idx+1];
 // Avoid routine suggestions for out-of-window or late/catch-up records.
 // A late dose needs individual review, not a shifted calendar applied blindly.
 if(asOf<current.date)return {message:`The selected routine dose is scheduled for ${readableDate(current.date)} (${current.label}). Review eligibility before recording.`};
 if(asOf>current.date)return {message:`The routine age-based date was ${readableDate(current.date)} (${current.label}). Review the complete immunisation record and catch-up guidance; select the follow-up manually.`};
 if(history.some(h=>str(h.vaccine_name).trim().toLowerCase()===str(product.name).trim().toLowerCase()&&Number(h.dose_number)===dose))return {message:"This vaccine/dose number already appears in the clinic history. Reconcile the record before selecting a follow-up."};
 if(!next)return {message:"No later routine childhood visit in this schedule. Select a date manually if clinically indicated."};
 const same=visits.slice(idx+1).find(v=>v.doses.some(d=>d.icn===icn));
 return {date:next.date,visit:next.label,due:next.doses.map(d=>d.name).join(", "),nextSame:same?`${same.label} — ${readableDate(same.date)}`:undefined,message:"Routine calendar suggestion only. Check the full Road to Health record, dose intervals and product guidance before confirming. This is not a list of confirmed outstanding doses."};
}

function patientAge(dob: string, asOf = today()): string {
 if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob > asOf) return "—";
 const birth = new Date(dob+"T00:00:00Z"), now = new Date(asOf+"T00:00:00Z");
 if (!Number.isFinite(birth.getTime()) || birth.toISOString().slice(0,10)!==dob || !Number.isFinite(now.getTime())) return "—";
 let months = (now.getUTCFullYear()-birth.getUTCFullYear())*12 + now.getUTCMonth()-birth.getUTCMonth();
 const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()+1, 0)).getUTCDate();
 if(now.getUTCDate()<Math.min(birth.getUTCDate(),monthEnd)) months--;
 if(months<1) { const days=Math.floor((now.getTime()-birth.getTime())/86400000); return `${days} ${days===1?"day":"days"}`; }
 const years=Math.floor(months/12), remaining=months%12;
 return years ? `${years} ${years===1?"year":"years"}, ${remaining} ${remaining===1?"month":"months"}` : `${months} ${months===1?"month":"months"}`;
}
// South African identity numbers encode YYMMDD in their first six digits.
// Return all plausible non-future dates because the century is not encoded.
function saIdBirthDates(raw: string, asOf = today()): string[] {
 const id = raw.replace(/\s/g, "");
 if (!/^\d{13}$/.test(id)) return [];
 const sum = [...id].reduce((total, digit, index) => {
  const n = Number(digit) * (index % 2 === 1 ? 2 : 1);
  return total + (n > 9 ? n - 9 : n);
 }, 0);
 if (sum % 10 !== 0) return [];
 const yy = Number(id.slice(0, 2));
 const mm = Number(id.slice(2, 4));
 const dd = Number(id.slice(4, 6));
 const century = Math.floor(Number(asOf.slice(0, 4)) / 100) * 100;
 return [century + yy, century - 100 + yy].flatMap(year => {
  const value = `${year}-${id.slice(2, 4)}-${id.slice(4, 6)}`;
  const date = new Date(Date.UTC(year, mm - 1, dd));
  return date.getUTCFullYear() === year && date.getUTCMonth() === mm - 1 &&
    date.getUTCDate() === dd && value <= asOf ? [value] : [];
 });
}
const ctl:CSSProperties={width:"100%",padding:11,border:"1px solid #cbd5e1",borderRadius:8,boxSizing:"border-box",background:"white",color:"#183646",fontSize:14};
const button:CSSProperties={background:"#075762",color:"white",padding:"11px 17px",border:0,borderRadius:8,cursor:"pointer",fontWeight:600};
const secondary:CSSProperties={...button,background:"#eef5f5",color:"#075762",border:"1px solid #cbd5e1"};
const panel:CSSProperties={padding:22,border:"1px solid #e0e7eb",borderRadius:15,background:"white",marginBottom:18};
const grid:CSSProperties={display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,220px),1fr))",gap:15};
const muted:CSSProperties={color:"#526575",fontSize:14,lineHeight:1.6};
const relationshipOptions = ["Mother","Father","Parent","Grandmother","Grandfather","Grandparent","Legal guardian","Foster parent","Aunt","Uncle","Sibling","Other caregiver"];
const allergyOptions = ["No known allergies","Unknown","Vaccine allergy","Medication allergy","Food allergy","Latex allergy","Multiple allergies","Other allergy"];
const dateFields = ["date_of_birth","expiry_date","date","next_appointment_date"];
const str=(v:any)=>v==null?"":String(v);
const label=(p:Row)=>`${p.first_name} ${p.surname} · ${p.patient_clinic_id || p.patient_id}`;
const batchLabel=(b:Row)=>`${b.product_name} · ${b.batch_number} · ${b.funding_source} · exp ${readableDate(b.expiry_date)} · ${b.closing_balance} ${b.stock_unit}`;
const display=(x:any)=>x==null?"—":typeof x==="boolean"?(x?"Yes":"No"):typeof x==="string"?readableDate(x):String(x);
function Table({rows,cols}:{rows:Row[];cols:string[]}) {return <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontSize:13,textAlign:"left"}}><thead><tr>{cols.map(c=><th key={c} style={{padding:11,background:"#eef5f5",whiteSpace:"nowrap"}}>{c.replace(/_/g," ")}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{cols.map(c=><td key={c} style={{padding:11,borderBottom:"1px solid #e2e8f0",whiteSpace:"pre-wrap"}}>{display(r[c])}</td>)}</tr>)}</tbody></table>{!rows.length&&<p style={muted}>No records found.</p>}</div>}
function downloadCsv(name:string,rows:Row[],cols:string[]) {const escape=(v:any)=>{let s=str(v);if(/^[\s]*[=+@\-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};const blob=new Blob([[cols.join(","),...rows.map(r=>cols.map(c=>escape(r[c])).join(","))].join("\r\n")],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
// Stock reports are clinic-scoped, read-only snapshots of the existing balance view.
const stockExportCols=["clinic","report_generated_at_sast","icn","product_name","batch_number","expiry_date","funding_source","stock_unit","doses_per_unit","opening_balance","units_received","transferred_in","transferred_out","units_opened","units_used","units_wasted","closing_balance","available_units","nominal_doses_remaining","stock_status","clinical_activation","availability_note"];
function stockAvailability(b:Row,asOf=today()):string {
 if(b.stock_status && b.stock_status!=="AVAILABLE")return `Stock status: ${b.stock_status}`;
 if(b.expiry_date && b.expiry_date<asOf)return "Expired — not for use";
 if(Number(b.closing_balance)<=0)return "No unopened stock balance";
 if(!["vial","single"].includes(b.stock_unit))return "Inventory item — not assessed as a vaccine";
 if(b.product_active===false)return "Clinical activation pending";
 if(b.product_active!==true)return "Clinical activation not confirmed";
 if(Number(b.available_units)<=0)return "No eligible unopened units";
 return Number(b.doses_per_unit)>1?"Unopened units available — open-vial rules apply":"Stock available for screening";
}
function stockReportRows(batches:Row[],clinic:string,generatedAt:string):Row[] {
 return batches.map(b=>({...b,clinic,report_generated_at_sast:readableDate(generatedAt)+" SAST",clinical_activation:["vial","single"].includes(b.stock_unit)?(b.product_active===true?"Active":b.product_active===false?"Inactive":"Unknown"):"Not assessed as vaccine",availability_note:stockAvailability(b)}));
}
function stockCsv(rows:Row[]):string {
 const quote=(v:unknown)=>{let s=String(v??"");if(typeof v!=="number"&&/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 return "\uFEFF"+[stockExportCols.map(quote).join(","),...rows.map(r=>stockExportCols.map(c=>quote(r[c])).join(","))].join("\r\n");
}
function saveStockFile(file:File){
 const url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function escapeReportHtml(value:unknown):string{return String(value??"—").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));}
function StockBalanceReport({batches,clinic,generatedAt,ready}:{batches:Row[];clinic:string;generatedAt:string;ready:boolean}){
 const [notice,setNotice]=useState("");
 const [sharing,setSharing]=useState(false);
 const reportRows=stockReportRows(batches,clinic,generatedAt);
 const filename=`DoseTrack-EPI-stock-${clinic.replace(/[^a-zA-Z0-9]+/g,"-").replace(/^-|-$/g,"")||"clinic"}-${today()}.csv`;
 const file=()=>new File([stockCsv(reportRows)],filename,{type:"text/csv;charset=utf-8"});
 const enabled=ready&&batches.length>0&&!sharing;
 const summaryCols=["icn","product_name","batch_number","expiry_date","funding_source","stock_unit","closing_balance","available_units","availability_note"];
 const movementCols=["icn","product_name","batch_number","stock_unit","opening_balance","units_received","transferred_in","transferred_out","units_opened","units_used","units_wasted","closing_balance"];
 const eligibilityCols=["icn","product_name","batch_number","expiry_date","funding_source","stock_unit","doses_per_unit","nominal_doses_remaining","available_units","stock_status","clinical_activation","availability_note"];
 const notes="Closing balance and available units are stock units, not administered doses. Nominal doses are theoretical, not a count of usable open-vial doses. Physical batch status is not clinical authorisation. Open-vial doses are reported separately in Open Vials.";
 function download(){if(!enabled)return;saveStockFile(file());setNotice("CSV downloaded. Attach it to an email if required.");}
 async function share(){if(!enabled)return;const attachment=file();try{
  if(typeof navigator.share==="function"&&typeof navigator.canShare==="function"&&navigator.canShare({files:[attachment]})){
   setSharing(true);await navigator.share({files:[attachment],title:`DoseTrack EPI stock balance — ${clinic}`,text:`Clinic stock report generated ${readableDate(generatedAt)} SAST.`});setNotice("Report handed to your device's sharing service.");return;
  }
  saveStockFile(attachment);setNotice("CSV downloaded. Attach it manually to the email draft. No email has been sent.");
  const subject=`DoseTrack EPI | Stock balance | ${clinic} | ${today()}`;
  const body=`Good day,\n\nPlease find attached the DoseTrack EPI stock balance report for ${clinic}, generated ${readableDate(generatedAt)} SAST.\n\nKind regards`;
  window.location.href=`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
 }catch(e){if(e instanceof Error&&e.name==="AbortError"){setNotice("Sharing cancelled. You can still download the CSV.");}else{setNotice("Unable to open sharing or email. Use Download CSV and attach the report manually.");}}finally{setSharing(false);}}
 function printReport(){if(!enabled)return;
  const w=window.open("","_blank","width=1200,height=800");if(!w){setNotice("Allow pop-ups for this site to open the printable report, or download CSV.");return;}
  w.opener=null;
  const htmlTable=(cols:string[])=>`<table><thead><tr>${cols.map(c=>`<th>${escapeReportHtml(c.replace(/_/g," "))}</th>`).join("")}</tr></thead><tbody>${reportRows.map(r=>`<tr>${cols.map(c=>`<td>${escapeReportHtml(display(r[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  w.document.open();w.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>DoseTrack EPI Stock Balance</title><style>@page{size:A4 landscape;margin:12mm}body{font-family:Arial,sans-serif;color:#183646;font-size:11px;margin:18px}h1{font-size:24px;color:#075762;margin-bottom:5px}h2{font-size:15px;margin-top:20px}table{border-collapse:collapse;width:100%;table-layout:auto;margin-bottom:16px}th,td{border:1px solid #cbd5e1;padding:5px;text-align:left;overflow-wrap:anywhere}th{background:#eef5f5}thead{display:table-header-group}tr{break-inside:avoid}p{line-height:1.5}button{padding:9px 15px}@media print{body{margin:0}.no-print{display:none}}</style></head><body><h1>DoseTrack EPI | Stock Balance</h1><p><strong>Clinic:</strong> ${escapeReportHtml(clinic)}<br><strong>Report generated:</strong> ${escapeReportHtml(readableDate(generatedAt))} SAST<br><strong>Batch records:</strong> ${reportRows.length} · Pilot inventory report</p><button class="no-print" id="stock-print-button">Print / Save as PDF</button><h2>Stock movement and closing balances</h2>${htmlTable(movementCols)}<h2>Batch expiry and availability</h2>${htmlTable(eligibilityCols)}<p>${escapeReportHtml(notes)}</p></body></html>`);w.document.close();w.document.getElementById("stock-print-button")?.addEventListener("click",()=>w.print());setNotice("Printable report opened. Select Save as PDF in the print dialog, then attach the PDF to your email.");
 }
 return <div style={panel}><h3 style={{marginTop:0}}>Stock balance report</h3><p style={muted}>{clinic} · {ready?`${readableDate(generatedAt)} SAST` : "Awaiting a fresh clinic stock snapshot"}</p>
 <div style={grid}>{[["Products with batch records",new Set(batches.map(b=>b.product_id)).size],["Batch records",batches.length],["Vaccine batches pending activation",batches.filter(b=>["vial","single"].includes(b.stock_unit)&&b.product_active===false).length]].map(([name,value])=><div key={name} style={{padding:14,background:"#eef5f5",borderRadius:8}}><div style={muted}>{name}</div><strong style={{fontSize:25}}>{value}</strong></div>)}</div>
 <div style={{display:"flex",gap:10,flexWrap:"wrap",margin:"18px 0"}}><button type="button" style={button} disabled={!enabled} onClick={download}>Download CSV (Excel)</button><button type="button" style={secondary} disabled={!enabled} onClick={printReport}>Print / Save PDF</button><button type="button" style={secondary} disabled={!enabled} onClick={share}>Share / Email report</button></div>
 <p style={muted}>Export includes all loaded batches at this clinic, including inactive products. Share opens your device's sharing options where supported; otherwise it downloads the CSV and opens an email draft for manual attachment. No email is sent automatically.</p>{notice&&<p role="status" style={{...muted,background:"#eef5f5",padding:10}}>{notice}</p>}
 <h3>Batch balances</h3><Table rows={reportRows} cols={summaryCols}/><details style={{marginTop:18}}><summary style={{cursor:"pointer",fontWeight:600}}>Detailed stock movements and reconciliation</summary><Table rows={reportRows} cols={movementCols}/></details><details style={{marginTop:18}}><summary style={{cursor:"pointer",fontWeight:600}}>Nominal doses and batch status</summary><Table rows={reportRows} cols={eligibilityCols}/></details><p style={muted}>{notes}</p></div>;
}

const registrationRequired = ["first_name","surname","date_of_birth","gender","postal_code","province"];
function requiredRegistrationErrors(f: Record<string,string>): Record<string,string> {
 const errors: Record<string,string> = {};
 for (const key of registrationRequired) if (!f[key]?.trim()) errors[key] = "This field is required";
 if (f.date_of_birth && f.date_of_birth > today()) errors.date_of_birth = "Date of birth cannot be in the future";
 return errors;
}
export default function DashboardPage(){
 const [registrationAttempted,setRegistrationAttempted] = useState(false);
 const [stockSnapshot,setStockSnapshot]=useState<{key:string;generatedAt:string}|null>(null);
 const router=useRouter();const [ctx,setCtx]=useState<Row|null>(null);const [site,setSite]=useState("");const [mod,setMod]=useState<Module>("home");const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);const [err,setErr]=useState("");const [msg,setMsg]=useState("");const [f,setF]=useState<Record<string,string>>({});const [q,setQ]=useState("");const [selected,setSelected]=useState("");const [rows,setRows]=useState<Record<string,Row[]>>({});const [history,setHistory]=useState<Row[]>([]);const [historyKey,setHistoryKey]=useState("");const [report,setReport]=useState<Row[]|null>(null);const [reportMonth,setReportMonth]=useState("");const [reorderQty,setReorderQty]=useState<Record<string,string>>({});const [receiptItems,setReceiptItems]=useState<Record<string,string>[]>([]);const [refresh,setRefresh]=useState(0);const request=useRef("");const lock=useRef(false);const [registrationReview,setRegistrationReview]=useState<{fingerprint:string;alreadyEpi:boolean}|null>(null);
 function field(k:string,v:string){setF(o=>k==="dose_number"&&o[k]!==v?{...o,[k]:v,next_appointment_date:""}:{...o,[k]:v});}
 function open(m:Module){if(lock.current)return;setStockSnapshot(null);setRegistrationAttempted(false);setRegistrationReview(null);setMod(m);setF({});setQ("");setSelected("");setHistory([]);setHistoryKey("");setReport(null);setReceiptItems([]);setReorderQty({});setRows({});setErr("");setMsg("");request.current="";}
 async function read(table:string,columns:string,siteScoped=true,extra?:{column:string,value:any}){let all:Row[]=[];for(let offset=0;;offset+=500){let query=supabase.from(table).select(columns);if(siteScoped)query=query.eq("site_id",site);if(extra)query=query.eq(extra.column,extra.value);const orderKey=table==="epi_patient_register"?"patient_id":table==="epi_patient_history"?"administration_id":table==="epi_stock_balance"||table==="epi_stock_received_summary"?"batch_id":table==="epi_open_vial_summary"?"vial_id":"id";const {data,error}=await query.order(orderKey).range(offset,offset+499);if(error)throw new Error(error.message);const page=(data||[]) as unknown as Row[];all=all.concat(page);if(page.length<500)return all;if(offset>=19500)throw new Error("Too many records; please request paginated server-side reporting.");}}
 async function rpc(name:string,args:Row){const {data,error}=await supabase.rpc(name,args);if(error)throw new Error(error.message);return data;}
 const action=(name:string,payload:Row)=>rpc("epi_clinical_action",{p_site_id:site,p_action:name,p_payload:payload});
 useEffect(()=>{let cancel=false;(async()=>{try{const {data,error}=await supabase.auth.getUser();if(cancel)return;if(error||!data.user){router.replace("/login");return;}const c=await rpc("epi_get_dashboard_context",{});if(cancel)return;if(c?.status!=="SUCCESS")throw new Error(c?.message||"Clinical access denied");if(c.user?.is_super_admin!==false){router.replace("/admin/dashboard");return;}const sites=c.sites||[];if(!sites.length)throw new Error("No active service clinic assigned.");const saved=localStorage.getItem("epi_selected_site_id");setSite(sites.some((s:Row)=>s.id===saved)?saved!:sites[0].id);setCtx(c);}catch(e){if(!cancel)setErr(e instanceof Error?e.message:String(e));}finally{if(!cancel)setLoading(false);}})();return()=>{cancel=true}},[router]);
 useEffect(()=>{if(!site||mod==="home"||mod==="register")return;let cancel=false;setLoading(true);setErr("");(async()=>{try{const result:Record<string,Row[]>={};const tasks:Promise<void>[]=[];const get=(key:string,table:string,columns:string,scope=true,extra?:{column:string,value:any})=>tasks.push(read(table,columns,scope,extra).then(v=>{result[key]=v;}));
 if(["patients","administer","appointments"].includes(mod))get("patients","epi_patient_register","patient_id,patient_clinic_id,first_name,surname,date_of_birth,age_months,gender,mobile_number,caregiver_name,caregiver_surname,caregiver_mobile,road_to_health_number,allergies,medical_history");
 if(["receive","reorder"].includes(mod))get("products","epi_products","id,name,icn,active,inventory_enabled,stock_unit,doses_per_unit",false,{column:"inventory_enabled",value:true});
 if(mod==="administer")get("products","epi_products","id,name,icn,active,inventory_enabled,stock_unit,doses_per_unit,open_vial_minutes,vial_rules_verified,vial_rules_reference",false,{column:"inventory_enabled",value:true});
 if(["balance","administer","vials","waste"].includes(mod))get("batches","epi_stock_balance","*");
 if(["vials","administer"].includes(mod))get("vials","epi_open_vials","id,site_id,product_id,batch_id,total_doses,doses_remaining,discard_at,opened_at,session_end_at,status");
 if(mod==="receive")get("received","epi_stock_received_summary","*");
 if(mod==="appointments")get("appointments","epi_appointments","id,patient_id,appointment_date,dose_number,status,notes");
 if(mod==="reorder")get("requests","epi_clinic_requests","id,destination_site_id,product_id,batch_id,request_type,quantity,funding_source,notes,status,created_at",true,{column:"request_type",value:"REORDER"});
 if(mod==="transfer"){
 tasks.push(rpc("epi_transfer_options",{p_site_id:site}).then(v=>{if(!v||!Array.isArray(v.batches)||!Array.isArray(v.sites))throw new Error("Invalid transfer options response");result.transferBatches=v.batches;result.transferSites=v.sites;}));
 tasks.push(rpc("epi_transfer_list",{p_site_id:site}).then(v=>{if(!Array.isArray(v))throw new Error("Invalid transfer history response");result.transfers=v;}));
 }
 if(mod==="cold")get("temperature","epi_cold_chain_readings","id,equipment,temperature_c,notes,action_taken,recorded_at");
 await Promise.all(tasks);if(!cancel){setRows(result);if(mod==="balance")setStockSnapshot({key:`${site}:${refresh}`,generatedAt:new Date().toISOString()});}}catch(e){if(!cancel){setRows({});setErr(e instanceof Error?e.message:String(e));}}finally{if(!cancel)setLoading(false);}})();return()=>{cancel=true}},[site,mod,refresh]);
 useEffect(()=>{setHistory([]);setHistoryKey("");if(!selected||!site||!["patients","administer"].includes(mod))return;let cancel=false;read("epi_patient_history","vaccine_name,dose_number,administration_date,administration_route,administration_site,batch_number,expiry_date,funding_source,next_appointment_date,healthcare_worker_name,clinical_notes",true,{column:"patient_id",value:selected}).then(v=>{if(!cancel){setHistory(v);setHistoryKey(`${site}:${selected}:${refresh}`);}}).catch(e=>{if(!cancel)setErr(e.message)});return()=>{cancel=true}},[selected,site,mod,refresh]);
 const patients=rows.patients||[],batches=rows.batches||[],products=rows.products||[],vials=rows.vials||[];
 const usable=batches.filter(b=>b.product_active===true&&b.expiry_date>=today()&&Number(b.available_units)>0);
 // Catalogue visibility is independent of clinical eligibility. The existing RPC
 // accepts vial/single products only; the current EPI catalogue uses these units for vaccines.
 const vaccineProducts=products.filter(p=>["vial","single"].includes(p.stock_unit)).sort((a,b)=>str(a.name).localeCompare(str(b.name)));
 const selectedVaccine=vaccineProducts.find(p=>p.id===f.vaccine_product_id);
 const validVials=(b:Row)=>vials.filter(v=>v.batch_id===b.batch_id&&v.product_id===b.product_id&&v.site_id===site&&v.status==="OPEN"&&Number(v.doses_remaining)>0&&new Date(v.discard_at).getTime()>Date.now()&&(!["3201252","3203220"].includes(str(b.icn))||(v.session_end_at&&new Date(v.session_end_at).getTime()>Date.now())));
 const rulesReady=(p:Row)=>Number(p.doses_per_unit)===1||(Number(p.doses_per_unit)>1&&p.vial_rules_verified===true&&Number(p.open_vial_minutes)>0&&str(p.vial_rules_reference).trim().length>0);
 const eligibleBatches=(p:Row)=>p.active===true&&rulesReady(p)?batches.filter(b=>b.product_id===p.id&&b.site_id===site&&b.product_active===true&&b.expiry_date>=today()&&b.stock_unit===p.stock_unit&&Number(b.doses_per_unit)===Number(p.doses_per_unit)&&(Number(p.doses_per_unit)>1?validVials(b).length>0:Number(b.available_units)>0)):[];
 function vaccineStatus(p:Row){
  if(p.active!==true)return "Clinical activation pending";
  if(!rulesReady(p))return "Vial protocol verification pending";
  if(eligibleBatches(p).length)return "Available for screening";
  const matching=batches.filter(b=>b.product_id===p.id&&b.site_id===site);
  if(Number(p.doses_per_unit)>1&&matching.some(b=>b.product_active===true&&b.expiry_date>=today()&&Number(b.available_units)>0))return "Open an eligible vial first";
  return matching.length?"No eligible stock / open vial":"No stock received at this clinic";
 }
 const vaccineBatches=selectedVaccine?eligibleBatches(selectedVaccine):[];
 const selectedEligibleBatch=vaccineBatches.find(b=>b.batch_id===f.batch_id);
 const canAdminister=()=>Boolean(selectedVaccine&&selectedEligibleBatch&&eligibleBatches(selectedVaccine).some(b=>b.batch_id===f.batch_id)&&(Number(selectedEligibleBatch.doses_per_unit)>1?validVials(selectedEligibleBatch).some(v=>v.id===f.vial_id):!f.vial_id));
 const chosenBatch=batches.find(b=>b.batch_id===f.batch_id);const current=patients.find(p=>p.patient_id===selected);const searchResults=patients.filter(p=>Object.values(p).some(v=>str(v).toLowerCase().includes(q.toLowerCase())));
 const followUp=mod==="administer"&&current?routineFollowUp(str(current.date_of_birth),selectedVaccine,f.dose_number||"",history,historyKey===`${site}:${selected}:${refresh}`&&!loading):null;
 async function run(fn:()=>Promise<any>,success:string,clear=true){if(lock.current||loading)return;lock.current=true;setBusy(true);setErr("");setMsg("");try{const data=await fn();setMsg(success+(typeof data==="string"?` Reference: ${data}`:""));if(clear){setF({});setReceiptItems([]);setRefresh(n=>n+1);request.current="";}return data;}catch(e){setErr(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy(false);}}
 const submit=(e:FormEvent,fn:()=>Promise<any>,message:string,clear=true)=>{e.preventDefault();void run(fn,message,clear);};
 const idKind = f.id_document_type || "none";
 const idBirthDates = idKind === "sa_id" ? saIdBirthDates(f.id_number || "") : [];
 function changePatientId(raw: string) {
  const value = idKind === "sa_id" ? raw.replace(/\s/g, "") : raw;
  if (idKind === "passport") { field("passport_number", value); return; }
  setF(old => {
   if ((old.id_number || "") === value) return old;
   if (idKind !== "sa_id") return {...old, id_number:value};
   const candidates = saIdBirthDates(value);
   return {...old, id_number:value, date_of_birth: candidates.includes(old.date_of_birth) ? old.date_of_birth : candidates[0] || old.date_of_birth || "", dob_confirmed:""};
  });
 }
 const registrationFingerprint=JSON.stringify([site,f]);
 const reviewCurrent=registrationReview?.fingerprint===registrationFingerprint;
 const needsAllergyDetails=Boolean(f.allergy_status && !["No known allergies","Unknown"].includes(f.allergy_status));
 async function registerPatient(e: FormEvent) {
  e.preventDefault();
  setErr(""); setMsg("");
  if (!validateRegistration(e.currentTarget as HTMLFormElement)) return;
  const dob = f.date_of_birth || "";
  if (!dob || dob > today()) {setErr("Enter a valid date of birth that is not in the future.");return;}
  if (idKind === "sa_id" && f.id_number) {
   if (!idBirthDates.length) {setErr("Enter a valid 13-digit South African ID number, or select birth certificate / other document if applicable.");return;}
   if (!idBirthDates.includes(dob)) {setErr("The date of birth must match the date encoded in the ID number.");return;}
   if (idBirthDates.length > 1 && f.dob_confirmed !== "yes") {setErr("Confirm the full birth year against the patient's identity document.");return;}
  }
  const allergyStatus = f.allergy_status || "Unknown";
  if (!allergyOptions.includes(allergyStatus)) {setErr("Select a valid allergy option.");return;}
  const patient:Record<string,string> = {...f, allergies: needsAllergyDetails ? `${allergyStatus}: ${f.allergy_details?.trim() || "Reaction details unknown"}` : allergyStatus};
  for (const key of registrationRequired) patient[key] = patient[key].trim();
  // One visible document field; maintain the existing database columns.
  patient.id_number = idKind === "sa_id" || idKind === "birth_certificate" ? (f.id_number || "").trim() : "";
  patient.passport_number = idKind === "passport" ? (f.passport_number || "").trim() : "";
  delete patient.id_document_type;
  delete patient.dob_confirmed;
  delete patient.allergy_status;
  delete patient.allergy_details;
  delete patient.medical_history;
  const result=await run(()=>rpc("epi_register_or_review_patient",{p_site_id:site,p_patient:patient,p_confirm_existing:reviewCurrent}),"",false);
  if (!result) return;
  if (result.status==="REVIEW") {
   setRegistrationReview({fingerprint:registrationFingerprint,alreadyEpi:result.already_epi===true});
   return;
  }
  if (!["NEW","ENROLLED","EXISTING"].includes(result.status) || typeof result.patient_id!=="string") {setErr("Unexpected registration response. Search patient records before retrying.");return;}
  open("patients");
  setSelected(result.patient_id);
  setMsg(result.status==="NEW"?"Patient registered successfully.":result.status==="ENROLLED"?"Existing patient enrolled in EPI successfully.":"Existing EPI patient opened. No duplicate record created.");
 }
 const registrationErrors = mod === "register" && registrationAttempted ? requiredRegistrationErrors(f) : {};
 const registrationError = (key:string) => registrationErrors[key];
 const registrationStyle = (key:string):CSSProperties => ({...ctl,marginTop:6,...(registrationError(key)?{border:"2px solid #dc2626",background:"#fff7f7"}:{})});
 const registrationHint = (key:string) => registrationError(key)?<small id={`reg-error-${key}`} style={{display:"block",marginTop:5,color:"#b91c1c",fontWeight:500}}>{registrationError(key)}</small>:null;
 const requiredMark = (required:boolean) => mod==="register"&&required?<span style={{color:"#b91c1c"}} aria-hidden="true"> *</span>:null;
 function validateRegistration(form:HTMLFormElement) {
  setRegistrationAttempted(true);
  const errors = requiredRegistrationErrors(f);
  if (Object.keys(errors).length) {
   setErr("Please complete all required fields highlighted in red.");
   const first = form.querySelector<HTMLElement>(`[name="${Object.keys(errors)[0]}"]`);
   first?.focus(); first?.scrollIntoView({block:"center",behavior:"smooth"});
   return false;
  }
  // Preserve normal browser format checks (e.g. optional emails, if entered).
  if (!form.reportValidity()) return false;
  return true;
 }
 const input=(key:string,title:string,required=false,type="text",min?:string)=> <label key={key} style={{display:"block",fontSize:14,fontWeight:600}}>{title}{requiredMark(required)}<input name={key} style={registrationStyle(key)} aria-invalid={Boolean(registrationError(key))} aria-describedby={registrationError(key)?`reg-error-${key}`:undefined} type={dateFields.includes(key)?"date":type} required={required} value={f[key]||""} min={min} max={mod==="register"&&key==="date_of_birth"?today():undefined} step={type==="number"&&key==="temperature_c"?"0.1":type==="number"?"1":undefined} onChange={e=>field(key,e.target.value)}/>{registrationHint(key)}</label>;
 const select=(key:string,title:string,options:{value:string,label:string}[],required=true,onChange?:(v:string)=>void)=><label style={{display:"block",fontSize:14,fontWeight:600}}>{title}{requiredMark(required)}<select name={key} style={registrationStyle(key)} aria-invalid={Boolean(registrationError(key))} aria-describedby={registrationError(key)?`reg-error-${key}`:undefined} required={required} value={f[key]||""} onChange={e=>{field(key,e.target.value);onChange?.(e.target.value);}}><option value="">Select {title.toLowerCase()}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>{registrationHint(key)}</label>;
 const patientOpts=patients.map(p=>({value:p.patient_id,label:label(p)}));const batchOpts=(list:Row[])=>list.map(b=>({value:b.batch_id,label:batchLabel(b)}));const funding=[{value:"public",label:"Public"},{value:"private",label:"Private"}];
 const save=(text:string)=><button style={{...button,marginTop:15,opacity:(busy||loading)?0.6:1}} disabled={busy||loading} type="submit">{busy?"Saving…":text}</button>;
 const patientSearch= <><input style={ctl} placeholder="Search by patient name, clinic number or caregiver contact" value={q} onChange={e=>setQ(e.target.value)}/><div style={{maxHeight:280,overflowY:"auto",marginTop:12}}>{searchResults.map(p=><button type="button" key={p.patient_id} style={{...secondary,display:"block",width:"100%",textAlign:"left",marginBottom:5,background:selected===p.patient_id?"#ccebea":"#f1f6f6"}} onClick={()=>{if(busy||lock.current||selected===p.patient_id)return;setF({});setHistory([]);setHistoryKey("");setSelected(p.patient_id);request.current="";}}>{label(p)} · DOB {readableDate(p.date_of_birth)}</button>)}{!searchResults.length&&<p style={muted}>No matching EPI patients at this clinic.</p>}</div></>;
 const patientDetails=current&&<div style={panel}><h3>{label(current)}</h3><p>Date of birth: {display(current.date_of_birth)} · Age: {patientAge(str(current.date_of_birth))}</p><p>Caregiver: {display(current.caregiver_name)} {str(current.caregiver_surname)} · {display(current.caregiver_mobile)}</p><p>Allergies: {display(current.allergies)} · Medical history: {display(current.medical_history)}</p><h3>Immunisation history</h3><p style={muted}>Dates and times shown in South African Standard Time (SAST).</p>{historyKey!==`${site}:${selected}:${refresh}`&&<p style={muted}>History is not yet available. Refresh if loading failed.</p>}<Table rows={historyKey===`${site}:${selected}:${refresh}`?history:[]} cols={["vaccine_name","dose_number","administration_date","administration_route","batch_number","funding_source","next_appointment_date","healthcare_worker_name"]}/></div>;
 async function logout(){if(lock.current)return;const {error}=await supabase.auth.signOut({scope:"local"});if(error){setErr(error.message);return;}localStorage.removeItem("epi_selected_site_id");router.replace("/login");}
 if(!ctx)return <main style={{padding:35}}>{err?<><p role="alert">{err}</p><button style={button} onClick={logout}>Return to login</button></>:"Verifying clinical access…"}</main>;
 return <main style={{minHeight:"100vh",background:"#f5f8fa",color:"#183646",fontFamily:"Arial,sans-serif"}}><header style={{background:"white",padding:"20px 5%",display:"flex",alignItems:"center",justifyContent:"space-between"}}><h1 style={{margin:0,fontSize:28}}>DoseTrack <span style={{color:"#087e89"}}>EPI</span></h1><button type="button" style={button} onClick={logout} disabled={busy}>Sign Out</button></header><div style={{maxWidth:1400,margin:"auto",padding:24}}><section style={{...panel,background:"linear-gradient(135deg,#075762,#1599a7)",color:"white"}}><p style={{fontSize:12,letterSpacing:2}}>EXPANDED PROGRAMME ON IMMUNISATION</p><h1 style={{color:"white",fontSize:30}}>Healthcare Worker Dashboard</h1><p>Welcome, {ctx.user.full_name}</p><p>{str(ctx.user.professional_category).replace(/_/g," ")} · Approved account</p></section><section style={panel}><label>Selected Service Clinic<select style={{...ctl,marginTop:8}} value={site} disabled={busy} onChange={e=>{open("home");setSite(e.target.value);localStorage.setItem("epi_selected_site_id",e.target.value);setLoading(false);}}>{ctx.sites.map((s:Row)=><option key={s.id} value={s.id}>{s.site_name} — {s.city||s.province||""}</option>)}</select></label></section>
 <p style={{...panel,background:"#fffbeb",color:"#854d0e"}}>Pilot testing only: use fictional patient records until shared patient access policies and vaccine protocols are verified.</p>{err&&<p role="alert" style={{...panel,color:"#9f1239",background:"#fff1f2"}}>{err}</p>}{msg&&<p role="status" style={{...panel,color:"#166534"}}>{msg}</p>}
 {mod==="home"?<>{[["Patient and Clinical Services",clinical],["Vaccine Inventory Management",inventory]].map(([heading,items])=><section key={String(heading)} style={{marginBottom:30}}><h2>{heading as string}</h2><div style={grid}>{(items as readonly (readonly [Module,string,string,string])[]).map(([key,icon,title,desc])=><button type="button" key={key} onClick={()=>open(key)} style={{...panel,cursor:"pointer",textAlign:"left",color:"#183646",fontSize:16}}><div style={{fontSize:30}}>{icon}</div><h3>{title}</h3><p style={muted}>{desc}</p><span style={{color:"#087e89",fontSize:14,fontWeight:600}}>Open module →</span></button>)}</div></section>)}</>:<><div style={{display:"flex",gap:16,alignItems:"center",marginBottom:18}}><button type="button" style={secondary} disabled={busy} onClick={()=>{open("home");setLoading(false);}}>← Back to dashboard</button><h2>{modules.find(m=>m[0]===mod)?.[2]}</h2><button type="button" style={secondary} disabled={busy||loading} onClick={()=>setRefresh(n=>n+1)}>Refresh</button></div>{loading?<p>Loading clinic records…</p>:<fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
 {mod==="register"&&<form style={panel} onSubmit={registerPatient} noValidate autoComplete="off"><h3>Patient demographics</h3><p style={muted}>Search existing EPI patients first. ID, birth certificate and passport are optional. Fields marked * are required. Use test records until shared patient security has been reviewed.</p><div style={grid}>{input("first_name","First name",true)}{input("surname","Surname",true)}
 <label style={{display:"block",fontSize:14,fontWeight:600}}>Identification type (optional)<select style={{...ctl,marginTop:6}} value={idKind} onChange={e=>{const value=e.target.value;setF(old=>({...old,id_document_type:value,id_number:"",passport_number:"",dob_confirmed:""}));}}><option value="none">No identification document</option><option value="sa_id">South African ID number</option><option value="birth_certificate">Birth certificate / other document</option><option value="passport">Passport</option></select></label>
 {idKind!=="none"&&<label style={{display:"block",fontSize:14,fontWeight:600}}>{idKind==="sa_id"?"South African ID number":idKind==="passport"?"Passport number":"Birth certificate / other document number"} (optional)<input name={idKind==="passport"?"passport_number":"id_number"} style={{...ctl,marginTop:6}} type="text" inputMode={idKind==="sa_id"?"numeric":"text"} autoComplete="off" maxLength={idKind==="sa_id"?13:undefined} placeholder="Enter document number" value={(idKind==="passport"?f.passport_number:f.id_number)||""} onChange={e=>changePatientId(e.target.value)}/>{idKind==="sa_id"&&f.id_number&&<small style={{display:"block",marginTop:6,color:idBirthDates.length?"#087e89":"#9f1239"}}>{idBirthDates.length?"Date of birth derived from ID.":"Enter a valid 13-digit South African ID."}</small>}</label>}
 <div style={{display:"block",fontSize:14,fontWeight:600}}><label htmlFor="patient-dob">Date of birth{requiredMark(true)}</label><input id="patient-dob" name="date_of_birth" style={registrationStyle("date_of_birth")} aria-invalid={Boolean(registrationError("date_of_birth"))} aria-describedby={registrationError("date_of_birth")?"reg-error-date_of_birth":undefined} type="date" required max={today()} value={f.date_of_birth||""} onChange={e=>setF(old=>({...old,date_of_birth:e.target.value,dob_confirmed:""}))}/>{registrationHint("date_of_birth")}{idBirthDates.length>1&&<span style={{display:"block",marginTop:8,fontSize:12,fontWeight:400,color:"#854d0e"}}>The ID does not identify the century. Confirm the full year; possible dates: {idBirthDates.join(" or ")}.<label style={{display:"block",marginTop:6}}><input type="checkbox" checked={f.dob_confirmed==="yes"} onChange={e=>field("dob_confirmed",e.target.checked?"yes":"")}/> Full date checked against the identity document</label></span>}</div>
 <label style={{display:"block",fontSize:14,fontWeight:600}}>Age (automatically calculated)<output aria-live="polite" style={{...ctl,display:"block",marginTop:6,background:"#eef5f5",fontWeight:600}}>{patientAge(f.date_of_birth||"")}</output></label>
 {select("gender","Gender",["Male","Female","Other","Unknown"].map(v=>({value:v,label:v})))}{input("mobile_number","Contact number")}{input("email","Email",false,"email")}{input("address","Address")}{input("suburb","Suburb")}{input("city","City")}{input("postal_code","Postal code",true)}{select("province","Province",["Eastern Cape","Free State","Gauteng","KwaZulu-Natal","Limpopo","Mpumalanga","Northern Cape","North West","Western Cape"].map(v=>({value:v,label:v})),true)}</div><h3>Caregiver and clinical information</h3><div style={grid}>{input("caregiver_name","Caregiver first name")}{input("caregiver_surname","Caregiver surname")}{select("caregiver_relationship","Relationship to patient",relationshipOptions.map(v=>({value:v,label:v})),false)}{input("caregiver_mobile","Caregiver mobile")}{input("caregiver_email","Caregiver email",false,"email")}{input("road_to_health_number","Road to Health number")}{select("allergy_status","Allergies",allergyOptions.map(v=>({value:v,label:v})),false,()=>field("allergy_details",""))}{needsAllergyDetails&&<label style={{display:"block",fontSize:14,fontWeight:600}}>Allergy details and previous reaction<textarea style={{...ctl,marginTop:6}} value={f.allergy_details||""} onChange={e=>field("allergy_details",e.target.value)} placeholder="Specify the allergen and known reaction"/></label>}</div>{reviewCurrent&&<div role="status" style={{...panel,background:"#fffbeb",color:"#854d0e",marginTop:16}}><h3>Existing patient found at this clinic</h3><p>{registrationReview?.alreadyEpi?"This patient already has an EPI record. Confirm the identity against the document before opening it. Existing data will not be overwritten.":"A matching shared patient record exists. Confirm the identity against the document and authorisation for EPI enrolment. Shared demographics will not be overwritten."}</p><button type="button" style={secondary} onClick={()=>setRegistrationReview(null)}>Cancel review</button></div>}{save(reviewCurrent?(registrationReview?.alreadyEpi?"Confirm identity and open record":"Confirm identity and enrol in EPI"):"Register patient")}</form>}
 {(mod==="patients"||mod==="administer")&&<><div style={panel}>{patientSearch}</div>{patientDetails}{mod==="patients"&&current&&<button style={button} onClick={()=>{const p=selected;open("administer");setSelected(p);}}>Administer vaccine for selected patient</button>}</>}
 {mod==="administer"&&current&&<form style={panel} onSubmit={e=>submit(e,()=>{if(!canAdminister()||historyKey!==`${site}:${selected}:${refresh}`)throw new Error("Select an eligible vaccine, batch and open vial if required; refresh stock and history before recording.");if(!request.current)request.current=crypto.randomUUID();return rpc("epi_administer_vaccine",{p_site_id:site,p_patient_id:selected,p_batch_id:f.batch_id,p_vial_id:f.vial_id||null,p_dose_number:Number(f.dose_number),p_route:f.route,p_administration_site:f.administration_site||null,p_consent:f.consent==="yes",p_screening_completed:f.screening==="yes",p_clinical_notes:f.notes||null,p_next_appointment_date:f.next_appointment_date||null,p_request_id:request.current})},"Vaccine administration recorded and stock updated.")}><h3>Record one administered dose</h3><p style={muted}>Confirm product, clinical eligibility, dose sequence, route and schedule using the approved protocol. If a save response is uncertain, check the patient history before starting another record. Multi-dose vaccines require a valid open vial. Do not use this screen to determine a clinical dose.</p><div style={{...panel,background:"#f8fbfc",padding:16}}><h4 style={{marginTop:0}}>EPI vaccine catalogue — clinic availability</h4><p style={muted}>All vaccine catalogue items are visible. Selecting a vaccine does not authorise its administration. Only an eligible batch and, where required, valid opened vial can be used.</p><Table rows={vaccineProducts.map(p=>({icn:p.icn,vaccine:p.name,unopened_stock:batches.filter(b=>b.product_id===p.id&&b.site_id===site&&b.expiry_date>=today()).reduce((n,b)=>n+Math.max(0,Number(b.closing_balance)||0),0),status:vaccineStatus(p)}))} cols={["icn","vaccine","unopened_stock","status"]}/></div><div style={grid}>{select("vaccine_product_id","Vaccine",vaccineProducts.map(p=>({value:p.id,label:`${p.name} · ${vaccineStatus(p)}`})),true,()=>{setF(o=>({...o,batch_id:"",vial_id:"",dose_number:"",route:"",administration_site:"",next_appointment_date:"",notes:"",consent:"",screening:""}));})}{selectedVaccine&&<p role="status" style={muted}>{vaccineStatus(selectedVaccine)}</p>}{selectedVaccine&&vaccineBatches.length>0&&select("batch_id","Batch number",batchOpts(vaccineBatches),true,()=>setF(o=>({...o,vial_id:"",consent:"",screening:""})))}{selectedEligibleBatch&&Number(selectedEligibleBatch.doses_per_unit)>1&&select("vial_id","Opened vial",validVials(selectedEligibleBatch).map(v=>({value:v.id,label:`${v.doses_remaining} doses · discard ${readableDate(v.discard_at)}`})),true,()=>setF(o=>({...o,consent:"",screening:""})))}{input("dose_number","Dose number",true,"number","0")}{select("route","Administration route",["IM","SC","ID","Oral"].map(v=>({value:v,label:v})))}{input("administration_site","Administration site")}{input("notes","Clinical notes")}</div><section style={{...panel,background:"#f8fbfc",marginTop:16,padding:16}}><h4 style={{marginTop:0}}>Follow-up appointment — routine EPI schedule</h4><p style={muted}>{followUp?.message}</p>{followUp?.date&&<><p><strong>Suggested next routine clinic visit: {readableDate(followUp.date)}</strong> ({followUp.visit})</p><p style={muted}>Routine vaccines at that visit: {followUp.due}</p>{followUp.nextSame&&<p style={muted}>Next routine dose of the selected vaccine: {followUp.nextSame}</p>}<button type="button" style={secondary} disabled={busy||loading||!canAdminister()} onClick={()=>{if(followUp.date)field("next_appointment_date",followUp.date);}}>Confirm reviewed schedule and use suggested date</button></>}<div style={{...grid,marginTop:12}}>{input("next_appointment_date","Clinician-confirmed follow-up date",false,"date",today())}</div><p style={muted}>You may enter a different clinically appropriate date or leave the field blank. Confirm clinic opening days and public holidays; do not move a vaccine appointment earlier than an approved interval. Saving the administration with a date creates an appointment. <a href={EPI_SCHEDULE_SOURCE} target="_blank" rel="noreferrer">NDoH schedule, 13 October 2026 (section 13.2)</a>.</p></section><p><label><input type="checkbox" required checked={f.consent==="yes"} onChange={e=>field("consent",e.target.checked?"yes":"")}/> Consent obtained</label></p><p><label><input type="checkbox" required checked={f.screening==="yes"} onChange={e=>field("screening",e.target.checked?"yes":"")}/> Clinical screening completed and product verified</label></p>{canAdminister()&&historyKey===`${site}:${selected}:${refresh}`?save("Record administered dose"):<p style={muted}>Recording is unavailable until an eligible batch, valid vial if required, and patient history are loaded.</p>}</form>}
 {mod==="appointments"&&<><form style={panel} onSubmit={e=>submit(e,()=>action("appointment_create",{patient_id:f.patient_id,date:f.date,notes:f.notes}),"Appointment created.")}><h3>Book appointment</h3><div style={grid}>{select("patient_id","Patient",patientOpts)}{input("date","Appointment date",true,"date",today())}{input("notes","Notes")}</div>{save("Book appointment")}</form><div style={panel}><h3>Appointments</h3><Table rows={(rows.appointments||[]).map(r=>({...r,patient:patients.find(p=>p.patient_id===r.patient_id)?label(patients.find(p=>p.patient_id===r.patient_id)!):r.patient_id}))} cols={["patient","appointment_date","status","dose_number","notes"]}/><form onSubmit={e=>submit(e,()=>action(f.appointment_action,{id:f.appointment_id,date:f.new_date,notes:f.reason}),"Appointment updated.")}><div style={grid}>{select("appointment_id","Open appointment",(rows.appointments||[]).filter(r=>["SCHEDULED","RESCHEDULED"].includes(r.status)).map(r=>({value:r.id,label:`${readableDate(r.appointment_date)} · ${patients.find(p=>p.patient_id===r.patient_id)?.first_name||r.patient_id}`})))}{select("appointment_action","Action",[{value:"appointment_reschedule",label:"Reschedule"},{value:"appointment_cancel",label:"Cancel"},{value:"appointment_missed",label:"Mark missed"},{value:"appointment_complete",label:"Mark visit completed (does not record a vaccine)"}])}{f.appointment_action==="appointment_reschedule"&&<label>New date<input type="date" required min={today()} style={ctl} value={f.new_date||""} onChange={e=>field("new_date",e.target.value)}/></label>}{input("reason","Reason / visit notes",true)}</div>{save("Update appointment")}</form></div></>}
 {mod==="receive"&&<><div style={panel}><h3>Stock Received — EPI order catalogue</h3><p style={muted}>ICN, description and stock unit are preloaded. Enter only the quantities actually received, batch numbers and expiry dates for the delivered products. Leave other rows blank. Add another batch if the same product has different lots.</p>
 <form onSubmit={e=>submit(e,async()=>{
  const items=receiptItems.filter(r=>r.batch_number?.trim()||r.expiry_date||r.quantity);
  if(!items.length)throw new Error("Enter at least one delivered stock line.");
  const seen=new Set<string>();
  for(const r of items){
   const p=products.find(p=>p.id===r.product_id);
   if(!p?.inventory_enabled)throw new Error("A selected product is not approved for receipt.");
   if(!r.batch_number?.trim()||!r.expiry_date||r.expiry_date<today()||!Number.isSafeInteger(Number(r.quantity))||Number(r.quantity)<=0||Number(r.quantity)>2147483647)throw new Error(`Complete a valid batch, expiry and positive whole quantity for ${p.name}.`);
   const k=JSON.stringify([r.product_id,r.batch_number.trim()]);if(seen.has(k))throw new Error(`Duplicate batch for ${p.name}. Combine quantities on one row.`);seen.add(k);
  }
  if(!["public","private"].includes(f.funding_source)||!f.reference?.trim())throw new Error("Select a funding source and enter the delivery reference.");
  return rpc("epi_receive_stock",{p_site_id:site,p_funding_source:f.funding_source,p_reference:f.reference.trim(),p_items:items.map(r=>({product_id:r.product_id,batch_number:r.batch_number.trim(),expiry_date:r.expiry_date,quantity:Number(r.quantity)}))});
 },"Stock receipt saved.")}>
 <div style={grid}>{select("funding_source","Funding source",funding)}{input("reference","Delivery / invoice reference",true)}</div>
 <div style={{overflowX:"auto",marginTop:16}}><table style={{width:"100%",minWidth:900,borderCollapse:"collapse",fontSize:14}}><thead><tr>{["ICN number","Item description","Stock unit","Batch number","Expiry date","Quantity received",""].map((h,i)=><th key={i} style={{textAlign:"left",padding:10,background:"#075762",color:"white"}}>{h}</th>)}</tr></thead><tbody>
 {[...products].sort((a,b)=>{const order=["3201252","999970U1422397","3203174","3203220","999970U2856894","3203131","3201783","3200868","3201333","3782468","3782522","3782523","3746704","3746712"];const rank=(p:Row)=>{const i=order.indexOf(p.icn);return i===-1?999:i;};return rank(a)-rank(b)||String(a.name).localeCompare(String(b.name));}).map(p=>{
  const lines=receiptItems.filter(r=>r.product_id===p.id);const keys=["base",...lines.filter(r=>r.line_id!=="base").map(r=>r.line_id)];
  return keys.map((key,i)=>{const line=lines.find(r=>r.line_id===key)||{};const touched=Boolean(line.batch_number?.trim()||line.expiry_date||line.quantity);const change=(k:string,v:string)=>setReceiptItems(old=>{const existing=old.find(r=>r.product_id===p.id&&r.line_id===key);return existing?old.map(r=>r.product_id===p.id&&r.line_id===key?{...r,[k]:v}:r):[...old,{product_id:p.id,line_id:key,batch_number:"",expiry_date:"",quantity:"",[k]:v}];});
  return <tr key={`${p.id}:${key}`} style={{borderBottom:"1px solid #dce5e8",background:i%2?"#f4f9fa":"white"}}>
   <td style={{padding:8,whiteSpace:"nowrap"}}>{p.icn||"—"}</td><td style={{padding:8,minWidth:200}}>{p.name}{Number(p.doses_per_unit)>1&&<div style={muted}>{p.doses_per_unit} nominal doses per vial</div>}</td><td style={{padding:8}}>{p.stock_unit}</td>
   <td style={{padding:8}}><input aria-label={`${p.name} batch ${i+1}`} style={ctl} disabled={!p.inventory_enabled} required={touched} value={line.batch_number||""} onChange={e=>change("batch_number",e.target.value)}/></td>
   <td style={{padding:8}}><input aria-label={`${p.name} expiry ${i+1}`} style={ctl} type="date" min={today()} disabled={!p.inventory_enabled} required={touched} value={line.expiry_date||""} onChange={e=>change("expiry_date",e.target.value)}/></td>
   <td style={{padding:8,minWidth:120}}><input aria-label={`${p.name} quantity ${i+1}`} style={ctl} type="number" min="1" step="1" max="2147483647" disabled={!p.inventory_enabled} required={touched} value={line.quantity||""} onChange={e=>change("quantity",e.target.value)}/></td>
   <td style={{padding:8,whiteSpace:"nowrap"}}>{i===0?<button type="button" style={secondary} disabled={!p.inventory_enabled} onClick={()=>setReceiptItems(old=>[...old,{product_id:p.id,line_id:crypto.randomUUID(),batch_number:"",expiry_date:"",quantity:""}])}>+ Batch</button>:<button type="button" style={secondary} onClick={()=>setReceiptItems(old=>old.filter(r=>!(r.product_id===p.id&&r.line_id===key)))}>Remove</button>}</td>
  </tr>;});})}
 </tbody></table></div>
 {!products.length&&<p>No products found. Load the EPI catalogue in Supabase.</p>}
 <p style={muted}>Quantities are stock units: for example, 5 BCG vials are 5 stock units (100 nominal doses). For tablets and capsules, enter individual units, not packs. Needle quantities are individual items.</p>
 {save("Save stock receipt")}</form></div><div style={panel}><h3>Received stock by batch</h3><Table rows={(rows.received||[]).map(r=>({...r,icn:r.icn||products.find(p=>p.id===r.product_id)?.icn||products.find(p=>p.name===r.product_name)?.icn||"—"}))} cols={["icn","product_name","batch_number","expiry_date","funding_source","stock_unit","units_received","nominal_doses_received"]}/></div></>}
 {mod==="balance"&&<StockBalanceReport key={`${site}:${refresh}`} clinic={str(ctx.sites.find((s:Row)=>s.id===site)?.site_name)||"Selected clinic"} generatedAt={stockSnapshot?.generatedAt||""} ready={stockSnapshot?.key===`${site}:${refresh}`&&!loading&&!err&&Array.isArray(rows.batches)&&batches.every(b=>b.site_id===site)} batches={stockSnapshot?.key===`${site}:${refresh}`&&!err&&batches.every(b=>b.site_id===site)?batches:[]}/>}
 {mod==="vials"&&<><form style={panel} onSubmit={e=>submit(e,()=>{const needsSession=["3201252","3203220"].includes(String(chosenBatch?.icn||""));if(needsSession&&!f.session_end_at)throw new Error("Immunisation session end required.");return rpc("epi_open_vial_with_session",{p_batch_id:f.batch_id,p_session_end_at:needsSession?`${f.session_end_at}:00+02:00`:null});},"Vial opened.")}><h3>Open a multi-dose vial</h3><p style={muted}>Opening is blocked by Supabase unless validated discard rules and active stock exist.</p>{select("batch_id","Multi-dose batch",batchOpts(usable.filter(b=>b.stock_unit==="vial"&&Number(b.doses_per_unit)>1)),true,()=>field("session_end_at",""))}{["3201252","3203220"].includes(String(chosenBatch?.icn||""))&&input("session_end_at","Immunisation session end (South African time)",true,"datetime-local")}<p style={muted}>If a session ends early, or stock is compromised, close the vial immediately and record wastage. A future discard deadline does not establish clinical suitability.</p>{save("Open vial")}</form><div style={panel}><h3>Opened vials</h3><Table rows={vials.map(v=>({...v,product_name:batches.find(b=>b.batch_id===v.batch_id)?.product_name,batch_number:batches.find(b=>b.batch_id===v.batch_id)?.batch_number}))} cols={["product_name","batch_number","status","doses_remaining","opened_at","session_end_at","discard_at"]}/><form onSubmit={e=>submit(e,()=>rpc("epi_close_vial",{p_vial_id:f.vial_id,p_reason:f.reason}),"Vial closed; remaining doses recorded as wasted.")}><div style={grid}>{select("vial_id","Vial to close",vials.filter(v=>v.status==="OPEN").map(v=>({value:v.id,label:`${batches.find(b=>b.batch_id===v.batch_id)?.product_name||v.batch_id} · ${v.doses_remaining} remaining · ${readableDate(v.opened_at)}`})))}{input("reason","Reason for closure / discard",true)}</div>{save("Close vial and record remaining wastage")}</form></div></>}
 {mod==="waste"&&<form style={panel} onSubmit={e=>submit(e,()=>action("waste",{batch_id:f.batch_id,quantity:Number(f.quantity),notes:f.notes}),"Unopened stock wastage recorded.")}><h3>Record unopened stock wastage</h3><p style={muted}>For open-vial dose wastage, use Open Vials. Quantities here are unopened stock units, including expired units.</p><div style={grid}>{select("batch_id","Stock batch",batchOpts(batches.filter(b=>Number(b.closing_balance)>0)))}{input("quantity","Units wasted",true,"number","1")}{input("notes","Reason",true)}</div>{save("Record wastage")}<Table rows={batches.filter(b=>Number(b.units_wasted)>0)} cols={["product_name","batch_number","stock_unit","units_wasted","closing_balance"]}/></form>}
 {mod==="reorder"&&<form style={panel} onSubmit={e=>submit(e,async()=>{
  const items=products.filter(p=>reorderQty[p.id]?.trim()).map(p=>({product:p,quantity:Number(reorderQty[p.id])}));
  if(!["public","private"].includes(f.funding_source))throw new Error("Select a funding source.");
  if(!f.notes?.trim())throw new Error("Enter the reason for the reorder.");
  if(!items.length)throw new Error("Enter a quantity for at least one product.");
  if(items.some(({product,quantity})=>!product.inventory_enabled||!Number.isInteger(quantity)||quantity<1||quantity>2147483647))throw new Error("Enter positive whole stock-unit quantities for inventory-enabled products.");
  let saved=0;let failed="";
  for(const {product,quantity} of items){
   try{
    const result=await action("reorder",{product_id:product.id,funding_source:f.funding_source,quantity,notes:f.notes.trim()});
    if(result===false||(result&&typeof result==="object"&&(result.error||["ERROR","FAILED","FAILURE"].includes(String(result.status).toUpperCase()))))throw new Error(String(result?.message||result?.error||"Request rejected"));
    saved++;setReorderQty(old=>{const next={...old};delete next[product.id];return next;});
   }catch(error){failed=`${product.name}: ${error instanceof Error?error.message:String(error)}`;break;}
  }
  try{const requests=await read("epi_clinic_requests","id,destination_site_id,product_id,batch_id,request_type,quantity,funding_source,notes,status,created_at",true,{column:"request_type",value:"REORDER"});setRows(old=>({...old,requests}));}catch(error){if(!failed)failed=`Could not reload saved requests: ${error instanceof Error?error.message:String(error)}`;}
  if(failed)throw new Error(`${saved} of ${items.length} requests acknowledged. ${failed}. Verify Saved requests (refresh if needed) before retrying any remaining rows, to avoid duplicates.`);
  setF({});
 },"Reorder requests saved; no stock moved.",false)}>
 <h3>Stock Reorder — EPI order catalogue</h3><p style={muted}>Enter quantities only for products to order. Leave other rows blank. Each selected row creates a local request for review; no order is sent to KESS.</p>
 <fieldset disabled={busy||loading} style={{border:0,padding:0,margin:0,minWidth:0}}>
 <div style={grid}>{select("funding_source","Funding source",funding)}{input("notes","Reason / notes",true)}</div>
 <div style={{overflowX:"auto",marginTop:16}}><table style={{width:"100%",minWidth:640,borderCollapse:"collapse",fontSize:14}}><thead><tr>{["ICN number","Item description","Stock unit","Quantity requested"].map(h=><th key={h} style={{textAlign:"left",padding:10,background:"#075762",color:"white"}}>{h}</th>)}</tr></thead><tbody>
 {[...products].sort((a,b)=>{const order=["3201252","999970U1422397","3203174","3203220","999970U2856894","3203131","3201783","3200868","3201333","3782468","3782522","3782523","3746704","3746712"];const rank=(p:Row)=>{const i=order.indexOf(p.icn);return i===-1?999:i;};return rank(a)-rank(b)||String(a.name).localeCompare(String(b.name));}).map(p=><tr key={p.id} style={{borderBottom:"1px solid #dce5e8"}}><td style={{padding:8,whiteSpace:"nowrap"}}>{p.icn||"—"}</td><td style={{padding:8,minWidth:200}}>{p.name}{Number(p.doses_per_unit)>1&&<div style={muted}>{p.doses_per_unit} nominal doses per vial</div>}</td><td style={{padding:8}}>{p.stock_unit}</td><td style={{padding:8,minWidth:120}}><input aria-label={`${p.name} quantity requested`} style={ctl} type="number" min="1" step="1" max="2147483647" disabled={!p.inventory_enabled} value={reorderQty[p.id]||""} onChange={e=>setReorderQty(old=>({...old,[p.id]:e.target.value}))}/></td></tr>)}
 </tbody></table></div>{!products.length&&<p>No inventory-enabled products found.</p>}
 <p style={muted}>Enter stock units, not doses. For example, 5 BCG vials are 5 stock units (100 nominal doses).</p>{save("Save stock reorder")}</fieldset></form>}
 {mod==="transfer"&&(rows.transferBatches&&rows.transferSites&&rows.transfers?<TransferPanel key={site} site={site} clinic={ctx.sites.find((s:Row)=>s.id===site)?.site_name||site} options={rows.transferBatches} sites={rows.transferSites} transfers={rows.transfers} run={run} rpc={rpc} refresh={()=>setRefresh(n=>n+1)}/>:<div style={panel}><p>Transfer data is not available. Confirm the SQL upgrade is installed and refresh.</p></div>)}
 {mod==="reorder"&&<><div style={panel}><h3>Saved requests</h3><Table rows={(rows.requests||[]).map(r=>({...r,product:products.find(p=>p.id===r.product_id)?.name||batches.find(b=>b.product_id===r.product_id)?.product_name||r.product_id,destination:(rows.sites||[]).find(s=>s.id===r.destination_site_id)?.site_name}))} cols={["id","product","destination","quantity","funding_source","status","notes","created_at"]}/><form onSubmit={e=>submit(e,()=>action("cancel_request",{id:f.request_id}),"Request cancelled.")}>{select("request_id","Open request",(rows.requests||[]).filter(r=>r.status==="REQUESTED").map(r=>({value:r.id,label:`${readableDate(r.created_at)} · ${r.quantity} units · ${r.notes}`})))}{save("Cancel request")}</form></div></>}
 {mod==="cold"&&<ColdChainPanel key={site} site={site} clinic={str(ctx.sites.find((s:Row)=>s.id===site)?.site_name)||"Selected clinic"} records={rows.temperature||[]} ready={Array.isArray(rows.temperature)} action={action} run={run}/>}
 {mod==="kess"&&<><UsageReporting key={`${site}:${refresh}`} site={site} clinic={str(ctx.sites.find((s:Row)=>s.id===site)?.site_name)||"Selected clinic"} province={str(ctx.sites.find((s:Row)=>s.id===site)?.province)} rpc={rpc} run={run}/><div style={panel}><h3>Monthly clinic stock and usage reconciliation</h3><p style={muted}>Draft reconciliation report; not a verified official KESS submission format. Stock units and doses are reported separately.</p><form onSubmit={e=>submit(e,async()=>{setReport(null);const month=f.month;const result=await action("kess",{month_start:`${month}-01`});setReport(Array.isArray(result)?result:[]);setReportMonth(month);},"Report generated.",false)}><label>Reporting month<input type="month" style={ctl} value={f.month||""} required onChange={e=>{field("month",e.target.value);setReport(null);}}/></label>{save("Run monthly report")}</form>{report!==null&&<><h4>{reportMonth} · {ctx.sites.find((s:Row)=>s.id===site)?.site_name}</h4><Table rows={report} cols={reportCols}/><button type="button" style={secondary} onClick={()=>downloadCsv(`EPI-clinic-${site}-${reportMonth}.csv`,report,reportCols)}>Export CSV</button></>}</div></>}
 </fieldset>}</>}
 <footer style={{textAlign:"center",padding:20,color:"#64748b",fontSize:13}}>DoseTrack EPI | Secure Clinical Access</footer></div></main>;
}
const reportCols=["icn","product_name","stock_unit","funding_source","opening_units","opening_adjustments","received_units","transfer_in_units","transfer_out_units","opened_units","used_units","wasted_units","closing_units","doses_administered","open_vial_doses_wasted"];

function TransferPanel({site,clinic,options,sites,transfers,run,refresh,rpc}:{site:string;clinic:string;options:Row[];sites:Row[];transfers:Row[];run:(fn:()=>Promise<any>,message:string,clear?:boolean)=>Promise<any>;refresh:()=>void;rpc:(name:string,args:Row)=>Promise<any>}){
 const [destination,setDestination]=useState("");const [reason,setReason]=useState("");const [search,setSearch]=useState("");const [quantities,setQuantities]=useState<Record<string,string>>({});
 const [direction,setDirection]=useState<"outgoing"|"incoming">("outgoing");const [statusFilter,setStatusFilter]=useState("ALL");
 const [selectedAction,setSelectedAction]=useState<{transfer:Row;action:string}|null>(null);const [actionNotes,setActionNotes]=useState("");const [verified,setVerified]=useState(false);const [actual,setActual]=useState<Record<string,string>>({});
 const createRef=useRef("");
 const selected=options.filter(b=>String(quantities[b.batch_id]||"").trim()!=="");
 const valid=selected.length>0&&selected.length<=100&&selected.every(b=>Number.isSafeInteger(Number(quantities[b.batch_id]))&&Number(quantities[b.batch_id])>0&&Number(quantities[b.batch_id])<=Number(b.available_units)&&Number(quantities[b.batch_id])<=2147483647);
 const filtered=options.filter(b=>[b.product_name,b.icn,b.batch_number,b.funding_source].some(v=>str(v).toLowerCase().includes(search.toLowerCase().trim())));
 const outgoing=transfers.filter(t=>t.source_site_id===site),incoming=transfers.filter(t=>t.destination_site_id===site);
 const active=(t:Row)=>["REQUESTED","APPROVED","DISPATCHED"].includes(t.status);
 const list=(direction==="outgoing"?outgoing:incoming).filter(t=>statusFilter==="ALL"||t.status===statusFilter);
 const requestAction=(action:string,payload:Row)=>rpc("epi_transfer_action",{p_site_id:site,p_action:action,p_payload:payload});
 const clearAction=()=>{setSelectedAction(null);setActionNotes("");setVerified(false);setActual({});};
 const beginAction=(t:Row,action:string)=>{setSelectedAction({transfer:t,action});setActionNotes("");setVerified(false);setActual({});};
 const actionTitle:Record<string,string>={approve:"Approve request",dispatch:"Dispatch stock",receive:"Confirm receipt",cancel:"Cancel request",reject:"Reject request",issue:"Report discrepancy / cold-chain issue"};
 const actionDone:Record<string,string>={approve:"Transfer approved. Stock has not been reserved.",dispatch:"Stock dispatched. Source balance updated.",receive:"Receipt confirmed. Destination balance updated.",cancel:"Transfer cancelled. No stock moved.",reject:"Transfer rejected. No stock moved.",issue:"Issue recorded. Stock remains in transit; no stock released."};
 async function create(e:FormEvent){e.preventDefault();if(!destination||!reason.trim()||!valid)return;if(!createRef.current)createRef.current=crypto.randomUUID();const result=await run(()=>requestAction("create",{id:createRef.current,destination_site_id:destination,notes:reason,items:selected.map(b=>({batch_id:b.batch_id,quantity:Number(quantities[b.batch_id])}))}),"Transfer request saved. No stock moved.");if(result){createRef.current="";setDestination("");setReason("");setQuantities({});setSearch("");}}
 const moving=selectedAction?.action==="dispatch"||selectedAction?.action==="receive";
 const actionLines:Row[]=selectedAction?.transfer.items||[];
 const quantitiesMatch=actionLines.length>0&&actionLines.every(i=>actual[i.id]!==undefined&&actual[i.id]!==""&&Number(actual[i.id])===Number(i.quantity));
 async function perform(e:FormEvent){e.preventDefault();if(!selectedAction)return;const {action,transfer}=selectedAction;if(action!=="approve"&&!actionNotes.trim())return;if(moving&&(!verified||!quantitiesMatch))return;const result=await run(()=>requestAction(action,{id:transfer.id,notes:actionNotes,verified,items:actionLines.map(i=>({id:i.id,quantity:Number(actual[i.id])}))}),actionDone[action]);if(result)clearAction();}
 function exportNote(t:Row){const cols=["reference","source_clinic","destination_clinic","status","created_at","icn","product_name","stock_unit","batch_number","expiry_date","funding_source","quantity","request_notes","audit_history"];downloadCsv(`DoseTrack-EPI-transfer-${t.id}.csv`,(t.items||[]).map((i:Row)=>({...i,reference:t.id,source_clinic:t.source_clinic,destination_clinic:t.destination_clinic,status:t.status,created_at:readableDate(t.created_at),expiry_date:readableDate(i.expiry_date),request_notes:t.notes,audit_history:(t.events||[]).map((e:Row)=>`${e.action} | ${readableDate(e.created_at)} | ${e.actor_name} | ${e.notes||""}`).join("; ")})),cols);}
 function printNote(t:Row){const w=window.open("","_blank","width=1000,height=750");if(!w){window.alert("Allow pop-ups or use Download CSV.");return;}w.opener=null;const esc=escapeReportHtml;const cols=["icn","product_name","stock_unit","batch_number","expiry_date","funding_source","quantity"];const html=`<!doctype html><html><head><meta charset="utf-8"><title>DoseTrack EPI Transfer ${esc(t.id)}</title><style>@page{size:A4 landscape;margin:12mm}body{font:13px Arial;color:#183646;margin:20px}h1{color:#075762}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;overflow-wrap:anywhere}th{background:#eef5f5}@media print{button{display:none}}</style></head><body><h1>DoseTrack EPI | Stock Transfer Note</h1><p>Reference: ${esc(t.id)}<br>From: ${esc(t.source_clinic)}<br>To: ${esc(t.destination_clinic)}<br>Status: ${esc(t.status)}<br>Created: ${esc(readableDate(t.created_at))} SAST<br>Reason: ${esc(t.notes)}</p><table><thead><tr>${cols.map(c=>`<th>${esc(c.replace(/_/g," "))}</th>`).join("")}</tr></thead><tbody>${(t.items||[]).map((i:Row)=>`<tr>${cols.map(c=>`<td>${esc(c==="expiry_date"?readableDate(i[c]):i[c])}</td>`).join("")}</tr>`).join("")}</tbody></table><h2>Audit history</h2><ul>${(t.events||[]).map((e:Row)=>`<li>${esc(e.action)} · ${esc(readableDate(e.created_at))} · ${esc(e.actor_name)} · ${esc(e.notes)}</li>`).join("")}</ul><p>Quantities are stock units, not doses. This printout is not proof of receipt unless the transfer is marked RECEIVED.</p><button id="print-transfer">Print / Save PDF</button></body></html>`;w.document.open();w.document.write(html);w.document.close();w.document.getElementById("print-transfer")?.addEventListener("click",()=>w.print());}
 const statusColor=(s:string)=>s==="RECEIVED"?"#166534":s==="DISPATCHED"?"#075985":s==="CANCELLED"||s==="REJECTED"?"#991b1b":"#854d0e";
 return <>
 <div style={grid}>{[["Outgoing open transfers",outgoing.filter(active).length],["Incoming open transfers",incoming.filter(active).length],["Transfers in transit",transfers.filter(t=>t.status==="DISPATCHED").length]].map(([label,value])=><div key={label} style={panel}><div style={muted}>{label}</div><strong style={{fontSize:28}}>{value}</strong></div>)}</div>
 <form style={panel} onSubmit={create}><h3 style={{marginTop:0}}>New multi-product transfer</h3><p style={muted}>From: <strong>{clinic}</strong>. Select unopened, unexpired inventory. Approval is not a reservation; the available balance is checked again at dispatch.</p><div style={grid}><label>Destination clinic<select style={ctl} required value={destination} onChange={e=>setDestination(e.target.value)}><option value="">Select destination clinic</option>{sites.map(s=><option key={s.id} value={s.id}>{s.site_name}{s.city?` — ${s.city}`:""}</option>)}</select></label><label>Reason / notes<input style={ctl} required value={reason} onChange={e=>setReason(e.target.value)} placeholder="Stock shortage, redistribution, etc."/></label></div>
 <label style={{display:"block",marginTop:15}}>Search vaccines, ICN or batch<input style={ctl} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search stock"/></label><p style={muted}>Enter quantities for each batch to transfer; leave other rows blank. {selected.length} line(s) selected{search?" (including hidden selections)":""}.</p><div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",minWidth:760,fontSize:14}}><thead><tr>{["ICN / product","Batch / expiry","Funding","Available stock","Transfer quantity"].map(h=><th key={h} style={{background:"#075762",color:"white",padding:10,textAlign:"left"}}>{h}</th>)}</tr></thead><tbody>{filtered.map(b=><tr key={b.batch_id} style={{borderBottom:"1px solid #e2e8f0"}}><td style={{padding:10}}><strong>{b.product_name}</strong><div style={muted}>{b.icn||"—"}</div></td><td style={{padding:10}}>{b.batch_number}<div style={muted}>{readableDate(b.expiry_date)}</div></td><td style={{padding:10}}>{b.funding_source}</td><td style={{padding:10}}>{b.available_units} {b.stock_unit}</td><td style={{padding:10,minWidth:110}}><input aria-label={`Quantity for ${b.product_name} batch ${b.batch_number}`} type="number" min={1} max={Math.min(Number(b.available_units),2147483647)} step={1} style={ctl} value={quantities[b.batch_id]||""} onChange={e=>setQuantities(old=>({...old,[b.batch_id]:e.target.value}))}/></td></tr>)}</tbody></table></div>{!filtered.length&&<p style={muted}>No matching eligible stock batches.</p>}<div style={{display:"flex",gap:10,flexWrap:"wrap",marginTop:15}}><button type="submit" style={button} disabled={!valid||!destination||!reason.trim()}>Submit transfer request ({selected.length})</button><button type="button" style={secondary} onClick={()=>{setQuantities({});setSearch("");}}>Clear quantities</button></div></form>
 <section style={panel}><h3 style={{marginTop:0}}>Transfer history</h3><div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",marginBottom:14}}><button type="button" style={direction==="outgoing"?button:secondary} onClick={()=>{clearAction();setDirection("outgoing");}}>Outgoing ({outgoing.length})</button><button type="button" style={direction==="incoming"?button:secondary} onClick={()=>{clearAction();setDirection("incoming");}}>Incoming ({incoming.length})</button><label>Status <select style={{...ctl,width:"auto"}} value={statusFilter} onChange={e=>{clearAction();setStatusFilter(e.target.value);}}>{["ALL","REQUESTED","APPROVED","DISPATCHED","RECEIVED","CANCELLED","REJECTED"].map(s=><option key={s} value={s}>{s}</option>)}</select></label><button type="button" style={secondary} onClick={refresh}>Refresh transfers</button></div>
 {!list.length&&<p style={muted}>No transfers match the selected view.</p>}{list.map(t=>{const isSource=t.source_site_id===site;const actions:string[]=isSource?(t.status==="REQUESTED"?["approve","reject","cancel"]:t.status==="APPROVED"?["dispatch","cancel"]:[]):(["REQUESTED","APPROVED"].includes(t.status)?["reject"]:t.status==="DISPATCHED"?["receive","issue"]:[]);const hasIssue=(t.events||[]).some((e:Row)=>e.action==="ISSUE");return <article key={t.id} style={{...panel,marginBottom:12,padding:16}}><div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}><strong>{isSource?`To: ${t.destination_clinic}`:`From: ${t.source_clinic}`}</strong><strong style={{color:statusColor(t.status)}}>{t.status}</strong></div><p style={muted}>{readableDate(t.created_at)} SAST · Reference: {t.id}</p><p>{t.notes}</p>{hasIssue&&<p style={{color:"#9f1239"}}>A discrepancy or cold-chain issue was reported. Check audit history and follow the clinic's resolution procedure before confirming receipt.</p>}<Table rows={t.items||[]} cols={["icn","product_name","batch_number","expiry_date","funding_source","stock_unit","quantity"]}/><details style={{margin:"10px 0"}}><summary>Audit history</summary><Table rows={t.events||[]} cols={["action","actor_name","created_at","notes"]}/>{!(t.events||[]).length&&<p style={muted}>Legacy request. Created {readableDate(t.created_at)} by staff ID {t.created_by}.</p>}</details><div style={{display:"flex",gap:8,flexWrap:"wrap"}}>{actions.map(a=><button key={a} type="button" style={a==="approve"||a==="dispatch"||a==="receive"?button:secondary} onClick={()=>beginAction(t,a)}>{actionTitle[a]}</button>)}<button type="button" style={secondary} onClick={()=>exportNote(t)}>Download CSV</button><button type="button" style={secondary} onClick={()=>printNote(t)}>Print / Save PDF</button></div>
 {selectedAction!==null&&selectedAction.transfer.id===t.id&&<form onSubmit={perform} style={{...panel,background:"#f8fbfc",marginTop:16}}><h4>{actionTitle[selectedAction.action]}</h4>{moving&&<><p style={muted}>Enter the actual number of unopened stock units for every line. Do not confirm a discrepancy or an unresolved cold-chain excursion. Report an issue instead of releasing affected stock.</p>{actionLines.map(i=><label key={i.id} style={{display:"block",marginBottom:9}}>{i.product_name} · batch {i.batch_number} · expected {i.quantity} {i.stock_unit}<input type="number" required min={0} step={1} style={ctl} value={actual[i.id]||""} onChange={e=>setActual(o=>({...o,[i.id]:e.target.value}))}/></label>)}<label style={{display:"block",marginBottom:12}}><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/> I have verified product, batch, expiry, quantities and documented transport/cold-chain conditions according to clinic protocol; no unresolved issues prevent this action.</label></>}<label>{moving?"Transport / cold-chain evidence and verification notes (required)":selectedAction.action==="approve"?"Approval notes (optional)":"Reason / details (required)"}<textarea required={selectedAction.action!=="approve"} value={actionNotes} onChange={e=>setActionNotes(e.target.value)} style={ctl} rows={3}/></label><div style={{display:"flex",gap:8,marginTop:12}}><button type="submit" style={button} disabled={(moving&&(!verified||!quantitiesMatch))||(selectedAction.action!=="approve"&&!actionNotes.trim())}>Confirm {selectedAction.action}</button><button type="button" style={secondary} onClick={clearAction}>Back</button></div>{moving&&!quantitiesMatch&&<p style={muted}>Actual quantities must match every line. Partial receipt is not supported in this version.</p>}</form>}</article>;})}</section></>;
}

// Read-only usage reports. Existing reconciliation is preserved separately.
const usageAges=["0–<1 year","1–5 years","6–10 years","11 years","12–16 years","17–19 years","20+ years","Unknown"];
const usageGenders=["Male","Female","Other","Unknown"];
function UsageReporting({site,clinic,province,rpc,run}:{site:string;clinic:string;province:string;rpc:(name:string,args:Row)=>Promise<any>;run:(fn:()=>Promise<any>,message:string,clear?:boolean)=>Promise<any>}){
 const [month,setMonth]=useState(today().slice(0,7));
 const [snapshot,setSnapshot]=useState<{month:string;rows:Row[]}|null>(null);
 const [tab,setTab]=useState<"weekly"|"demographic"|"trend">("weekly");
 const [product,setProduct]=useState("");const [ageGroup,setAgeGroup]=useState("");const [gender,setGender]=useState("");const [funding,setFunding]=useState("");
 const records=snapshot?.month===month?snapshot.rows:[];
 const availableProducts=Array.from(new Map(records.map(r=>[str(r.product_id),`${str(r.product_name)}${r.icn?` · ${r.icn}`:""}`])).entries()).sort((a,b)=>a[1].localeCompare(b[1]));
 const availableFunding=Array.from(new Set(records.map(r=>str(r.funding_source)))).sort();
 const filtered=records.filter(r=>(!product||str(r.product_id)===product)&&(!ageGroup||r.age_group===ageGroup)&&(!gender||r.gender===gender)&&(!funding||r.funding_source===funding));
 const current=filtered.filter(r=>r.report_month===month);
 const doses=(r:Row)=>Number(r.doses_administered)||0;
 const sum=(rs:Row[])=>rs.reduce((s,r)=>s+doses(r),0);
 const months=Array.from({length:12},(_,i)=>{const [y,m]=month.split("-").map(Number);const d=new Date(Date.UTC(y,m-1-11+i,1));return Number.isFinite(d.getTime())?d.toISOString().slice(0,7):"";}).filter(Boolean);
 const scope={clinic,province:province||"Unknown",report_month:month};
 const weeklyMap=new Map<string,Row>();
 for(const r of current){const k=JSON.stringify([r.product_id,r.dose_number,r.funding_source]);const out=weeklyMap.get(k)||{...scope,icn:r.icn,product:r.product_name,dose_number:r.dose_number??"Unknown",funding_source:r.funding_source,week_1:0,week_2:0,week_3:0,week_4:0,week_5:0,grand_total:0};const wk=`week_${r.week_number}`;if(Number(r.week_number)>=1&&Number(r.week_number)<=5)out[wk]+=doses(r);out.grand_total+=doses(r);weeklyMap.set(k,out);}
 const weekly=Array.from(weeklyMap.values()).sort((a,b)=>str(a.product).localeCompare(str(b.product))||Number(a.dose_number)-Number(b.dose_number)||str(a.funding_source).localeCompare(str(b.funding_source)));
 const demographicMap=new Map<string,Row>();
 for(const r of current){const k=JSON.stringify([r.product_id,r.dose_number,r.funding_source,r.age_group]);const out=demographicMap.get(k)||{...scope,icn:r.icn,product:r.product_name,dose_number:r.dose_number??"Unknown",funding_source:r.funding_source,age_group:r.age_group,male:0,female:0,other:0,unknown:0,total:0};const g=str(r.gender).toLowerCase();out[usageGenders.map(x=>x.toLowerCase()).includes(g)?g:"unknown"]+=doses(r);out.total+=doses(r);demographicMap.set(k,out);}
 const demographics=Array.from(demographicMap.values()).sort((a,b)=>str(a.product).localeCompare(str(b.product))||Number(a.dose_number)-Number(b.dose_number)||usageAges.indexOf(a.age_group)-usageAges.indexOf(b.age_group));
 const trendMap=new Map<string,Row>();
 for(const r of filtered){const k=JSON.stringify([r.product_id,r.funding_source]);const out=trendMap.get(k)||{clinic,province:province||"Unknown",icn:r.icn,product:r.product_name,funding_source:r.funding_source,...Object.fromEntries(months.map(m=>[m,0])),total:0};out[r.report_month]=(Number(out[r.report_month])||0)+doses(r);out.total+=doses(r);trendMap.set(k,out);}
 const trends=Array.from(trendMap.values()).sort((a,b)=>str(a.product).localeCompare(str(b.product))||str(a.funding_source).localeCompare(str(b.funding_source)));
 const monthlyTotals=months.map(m=>({month:m,total:sum(filtered.filter(r=>r.report_month===m))}));const peak=Math.max(1,...monthlyTotals.map(m=>m.total));
 const weeklyCols=["clinic","province","report_month","icn","product","dose_number","funding_source","week_1","week_2","week_3","week_4","week_5","grand_total"];
 const demographicCols=["clinic","province","report_month","icn","product","dose_number","funding_source","age_group","male","female","other","unknown","total"];
 const trendCols=["clinic","province","icn","product","funding_source",...months,"total"];
 const tableRows=tab==="weekly"?weekly:tab==="demographic"?demographics:trends;
 const columns=tab==="weekly"?weeklyCols:tab==="demographic"?demographicCols:trendCols;
 const heading=tab==="weekly"?"Weekly medication / vaccine usage":tab==="demographic"?"Usage by age and gender":"12-month usage trends";
 const filterSummary=`Product: ${availableProducts.find(p=>p[0]===product)?.[1]||"All"} · Age: ${ageGroup||"All"} · Gender: ${gender||"All"} · Funding: ${funding||"All"}`;
 function printUsage(){if(!snapshot||snapshot.month!==month)return;const w=window.open("","_blank","width=1000,height=750");if(!w){window.alert("Allow pop-ups or download CSV.");return;}w.opener=null;const esc=escapeReportHtml;w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(heading)}</title><style>@page{size:A4 landscape;margin:10mm}body{font:12px Arial;color:#183646}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:5px;text-align:left}th{background:#eef5f5}thead{display:table-header-group}tr{break-inside:avoid}@media print{button{display:none}}</style></head><body><h1>DoseTrack EPI | ${esc(heading)}</h1><p>${esc(clinic)} · ${esc(province)} · ${esc(month)} · ${esc(filterSummary)}</p><p>Recorded administered quantities only. Draft operational report; not a certified KESS return.</p><table><thead><tr>${columns.map(c=>`<th>${esc(c.replace(/_/g," "))}</th>`).join("")}</tr></thead><tbody>${tableRows.map(r=>`<tr>${columns.map(c=>`<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody></table><button onclick="window.print()">Print / Save PDF</button></body></html>`);w.document.close();w.focus();}
 const optionSelect=(name:string,value:string,change:(v:string)=>void,options:[string,string][]) => <label>{name}<select style={ctl} value={value} onChange={e=>change(e.target.value)}><option value="">All</option>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>;
 return <section style={panel}><h3>Clinical usage reports</h3><p style={muted}>{clinic} · {province||"Province not recorded"}. Change the service clinic above to report another authorised clinic.</p><p style={muted}>Draft operational reports from recorded administrations, not stock issues. Age is calculated on the administration date. Weeks are days 1–7, 8–14, 15–21, 22–28 and 29–end of month (confirm the KESS week convention).</p>
 <form onSubmit={async e=>{e.preventDefault();setSnapshot(null);const selectedMonth=month;await run(async()=>{const result=await rpc("epi_usage_reporting",{p_site_id:site,p_month:`${selectedMonth}-01`});if(!Array.isArray(result))throw new Error("Unexpected usage report response");setSnapshot({month:selectedMonth,rows:result});setProduct("");setAgeGroup("");setGender("");setFunding("");return result;},"Usage reports generated.",false);}}><label>Reporting month<input type="month" required max={today().slice(0,7)} style={ctl} value={month} onChange={e=>{setMonth(e.target.value);setSnapshot(null);}}/></label><button style={button} type="submit">Run usage reports</button></form>
 {snapshot&&snapshot.month===month&&<><div style={{...grid,marginTop:16}}>{optionSelect("Product",product,setProduct,availableProducts)}{optionSelect("Age group",ageGroup,setAgeGroup,usageAges.map(v=>[v,v]))}{optionSelect("Gender",gender,setGender,usageGenders.map(v=>[v,v]))}{optionSelect("Funding source",funding,setFunding,availableFunding.map(v=>[v,v]))}</div><div style={{display:"flex",gap:8,flexWrap:"wrap",margin:"18px 0"}}>{([['weekly','1. Weekly usage'],['demographic','2. Age & gender'],['trend','3. Monthly trends']] as const).map(([v,l])=><button key={v} type="button" aria-pressed={tab===v} style={tab===v?button:secondary} onClick={()=>setTab(v)}>{l}</button>)}</div><h3>{heading}</h3><p><strong>{sum(current).toLocaleString("en-ZA")}</strong> administered quantities in selected month (filtered).</p><p style={muted}>{filterSummary}</p>{tab==="trend"&&<div style={{marginBottom:20}}>{monthlyTotals.map(m=><div key={m.month} style={{display:"grid",gridTemplateColumns:"75px 1fr 60px",gap:8,alignItems:"center",margin:"6px 0"}}><span>{m.month}</span><div style={{background:"#eef5f5",height:14,borderRadius:4}}><div style={{background:"#087e89",height:14,width:`${m.total/peak*100}%`,borderRadius:4}}/></div><strong>{m.total}</strong></div>)}</div>}<Table rows={tableRows} cols={columns}/><div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:14}}><button type="button" style={secondary} onClick={()=>downloadCsv(`EPI-${site}-${month}-${tab}.csv`,tableRows.map(r=>({...r,filter_product:availableProducts.find(p=>p[0]===product)?.[1]||"All",filter_age:ageGroup||"All",filter_gender:gender||"All",filter_funding:funding||"All"})),[...columns,"filter_product","filter_age","filter_gender","filter_funding"])}>Download Excel-compatible CSV</button><button type="button" style={secondary} onClick={printUsage}>Print / Save PDF</button></div><p style={muted}>Zero means no matching recorded administrations, not verified zero service delivery. Product names and dose sequence are taken from the existing records. Fully immunised children and pregnancy-specific indicators require approved definitions and additional validated clinical data.</p></>}
 </section>;
}

// Refrigerator monitoring only. Product-specific protocols override this display range.
function coldTemperature(value:unknown):number|null {
 if(value==null||String(value).trim()==="")return null;
 const n=Number(value);return Number.isFinite(n)&&n>=-100&&n<=100?n:null;
}
function coldStatus(value:unknown):string {
 const n=coldTemperature(value);
 return n===null?"Invalid / missing":n<=0?"Freezing risk":n<2?"Too cold":n<=8?"Normal":"Overheating";
}
function ColdChainPanel({clinic,site,records,ready,action,run}:{clinic:string;site:string;records:Row[];ready:boolean;action:(name:string,payload:Row)=>Promise<any>;run:(fn:()=>Promise<any>,message:string,clear?:boolean)=>Promise<any>}){
 const [equipment,setEquipment]=useState("");
 const [temperature,setTemperature]=useState("");
 const [observation,setObservation]=useState("");
 const [details,setDetails]=useState("");
 const [actions,setActions]=useState<string[]>([]);
 const [actionDetails,setActionDetails]=useState("");
 const [historyMonth,setHistoryMonth]=useState(today().slice(0,7));
 const [historyEquipment,setHistoryEquipment]=useState("");
 const [historyStatus,setHistoryStatus]=useState("");
 const t=coldTemperature(temperature),status=coldStatus(temperature),normal=status==="Normal",excursion=t!==null&&!normal;
 const obsOptions=["Temperature within range","Power failure / load shedding","Fridge door left open","Suspected freezing","Fridge overheating","Equipment malfunction","Temperature probe issue","Unknown cause","Other"];
 const actionOptions=["Affected vaccines isolated and labelled DO NOT USE","Transferred to validated backup refrigerator","Responsible pharmacist / cold-chain lead notified","Maintenance requested","Temperature rechecked / logger reviewed","Escalation or corrective action pending","Other"];
 const valid=equipment.trim().length>0&&t!==null&&(!excursion||(observation!==""&&observation!=="Temperature within range"&&details.trim()!==""&&actions.length>0&&actionDetails.trim()!==""))&&(observation!=="Other"||details.trim()!=="")&&(!actions.includes("Other")||actionDetails.trim()!=="")&&(!actions.includes("Escalation or corrective action pending")||actionDetails.trim()!=="");
 const color=normal?"#166534":status==="Too cold"?"#92400e":"#991b1b";
 const all=records.map((r):Row=>({...r,status:coldStatus(r.temperature_c),recorded_at_sast:readableDate(r.recorded_at)})).sort((a,b)=>String(b.recorded_at).localeCompare(String(a.recorded_at)));
 const equipmentOptions=Array.from(new Set(records.map(r=>str(r.equipment)).filter(Boolean))).sort();
 const inMonth=(r:Row)=>{const d=new Date(r.recorded_at);if(!Number.isFinite(d.getTime()))return !historyMonth;const parts=new Intl.DateTimeFormat("en-CA",{timeZone:SA_ZONE,year:"numeric",month:"2-digit"}).formatToParts(d);return !historyMonth||`${parts.find(x=>x.type==="year")?.value}-${parts.find(x=>x.type==="month")?.value}`===historyMonth;};
 const period=all.filter(r=>inMonth(r)&&(!historyEquipment||r.equipment===historyEquipment));
 const shown=period.filter(r=>!historyStatus||r.status===historyStatus);
 const latest=all.find(r=>r.equipment===equipment.trim());
 const cols=["clinic","equipment","temperature_c","status","recorded_at_sast","notes","action_taken"];
 async function saveReading(e:FormEvent){
  e.preventDefault();if(!valid||t===null)return;
  // Persist only staff-confirmed observations and actions. No automatic claims of quarantine.
  const notes=[observation,details.trim()].filter(Boolean).join(" — ");
  const taken=[...actions,actionDetails.trim()].filter(Boolean).join("; ");
  await run(async()=>{const result=await action("temperature",{equipment:equipment.trim(),temperature_c:String(t),notes,action_taken:taken});setTemperature("");setObservation("");setDetails("");setActions([]);setActionDetails("");return result;},"Temperature reading recorded.");
 }
 function exportLog(){
  const quote=(v:unknown)=>{let s=String(v??"");if(/^\s*[=+@\-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const lines=[cols.join(","),...shown.map(r=>cols.map(c=>c==="temperature_c"&&coldTemperature(r[c])!==null?String(coldTemperature(r[c])):quote(c==="clinic"?clinic:r[c])).join(","))];
  const url=URL.createObjectURL(new Blob(["\uFEFF"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=`EPI-cold-chain-${site}-${historyMonth||"all"}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <>
  <form style={panel} onSubmit={saveReading}>
   <h3 style={{marginTop:0}}>Record refrigerator temperature</h3><p style={muted}>{clinic} · Standard refrigerator range: +2°C to +8°C. Manual readings only; follow approved product-specific storage and incident procedures.</p>
   <div style={grid}>
    <label>Fridge / equipment identifier *<input style={ctl} required list="cold-equipment-list" placeholder="e.g. Vaccine Fridge 01" value={equipment} onChange={e=>setEquipment(e.target.value)}/><datalist id="cold-equipment-list">{equipmentOptions.map(x=><option key={x} value={x}/>)}</datalist>{latest&&<small>Last logged: {latest.temperature_c}°C · {latest.recorded_at_sast}</small>}</label>
    <label>Quick temperature selection (°C)<select style={ctl} value={t!==null&&Number.isInteger(t)&&t>=-5&&t<=26?String(t):""} onChange={e=>setTemperature(e.target.value)}><option value="">Select −5 to +26°C</option>{Array.from({length:32},(_,i)=>i-5).map(n=><option key={n} value={n}>{n>0?"+":""}{n}°C — {coldStatus(n)}</option>)}</select></label>
    <label>Exact temperature (°C) *<input style={ctl} type="number" inputMode="decimal" step="any" min={-100} max={100} required placeholder="e.g. 4.5" value={temperature} onChange={e=>setTemperature(e.target.value)}/><small style={muted}>Decimals and readings outside the quick-select range are accepted.</small></label>
   </div>
   <div aria-live="polite" style={{margin:"16px 0",padding:18,borderRadius:10,background:t===null?"#f1f5f9":normal?"#dcfce7":"#fff1f2",color:t===null?"#526575":color}}><strong style={{fontSize:28}}>{t===null?"—":`${t}°C`}</strong><strong style={{marginLeft:16}}>{t===null?"Select or enter a reading":status}</strong>{excursion&&<p style={{marginBottom:0}}>Cold-chain excursion: stop use of affected vaccines, isolate and label DO NOT USE, maintain appropriate storage and notify the responsible pharmacist / cold-chain lead. Follow the approved incident procedure. Do not release or discard stock based on this reading alone.</p>}</div>
   <div style={{height:12,borderRadius:8,background:"linear-gradient(to right,#2563eb 0%,#2563eb 16.13%,#eab308 16.13%,#eab308 22.58%,#16a34a 22.58%,#16a34a 41.94%,#dc2626 41.94%,#dc2626 100%)",position:"relative"}}>{t!==null&&<span style={{position:"absolute",left:`${Math.min(100,Math.max(0,(t+5)/31*100))}%`,top:-4,height:20,width:4,background:"#183646",border:"1px solid white",transform:"translateX(-50%)"}}/>}</div><div style={{display:"flex",justifyContent:"space-between",fontSize:12,marginBottom:18}}><span>−5°C</span><span>0°C / 2°C / 8°C</span><span>+26°C</span></div>
   <div style={grid}><label>Observations {excursion?"*":"(optional)"}<select style={ctl} required={excursion} value={observation} onChange={e=>setObservation(e.target.value)}><option value="">Select observation</option>{obsOptions.map(x=><option key={x} value={x} disabled={excursion&&x==="Temperature within range"}>{x}</option>)}</select></label><label>Observation details {excursion||observation==="Other"?"*":"(optional)"}<textarea style={ctl} rows={3} required={excursion||observation==="Other"} value={details} onChange={e=>setDetails(e.target.value)} placeholder="Duration / suspected start, min/max, affected stock, cause if known"/></label></div>
   <h4>Corrective actions {excursion?"*":"(optional)"}</h4><p style={muted}>Select only actions actually taken. If action is pending, document the escalation and next steps.</p><div style={grid}>{actionOptions.map(x=><label key={x} style={{display:"flex",gap:8,alignItems:"flex-start"}}><input type="checkbox" checked={actions.includes(x)} onChange={e=>setActions(old=>e.target.checked?[...old,x]:old.filter(y=>y!==x))}/>{x}</label>)}</div>
   <label style={{display:"block",marginTop:16}}>Corrective action details {excursion||actions.includes("Other")||actions.includes("Escalation or corrective action pending")?"*":"(optional)"}<textarea style={ctl} rows={3} required={excursion||actions.includes("Other")||actions.includes("Escalation or corrective action pending")} value={actionDetails} onChange={e=>setActionDetails(e.target.value)} placeholder="Who was notified, time, affected stock / batches, reference and pending follow-up"/></label>
   <button type="submit" style={{...button,marginTop:14,opacity:valid?1:.5}} disabled={!valid}>Save temperature reading</button><p style={muted}>Date, time and recording user are captured by the existing database. Saving does not quarantine stock in the inventory system or send an alert.</p>
  </form>
  <section style={panel}><h3 style={{marginTop:0}}>Temperature history &amp; excursion report</h3><p style={muted}>Selected clinic · SAST · Counts represent readings, not separate incidents.</p>{!ready?<p>History unavailable. Refresh to retrieve records.</p>:<>
   <div style={grid}><label>Reporting month<input type="month" style={ctl} value={historyMonth} onChange={e=>setHistoryMonth(e.target.value)}/><button type="button" style={{...secondary,marginTop:5}} onClick={()=>setHistoryMonth("")}>All months</button></label><label>Equipment<select style={ctl} value={historyEquipment} onChange={e=>setHistoryEquipment(e.target.value)}><option value="">All equipment</option>{equipmentOptions.map(x=><option key={x}>{x}</option>)}</select></label><label>Status<select style={ctl} value={historyStatus} onChange={e=>setHistoryStatus(e.target.value)}><option value="">All readings</option>{["Normal","Freezing risk","Too cold","Overheating","Invalid / missing"].map(x=><option key={x}>{x}</option>)}</select></label></div>
   <div style={{...grid,margin:"16px 0"}}>{["Normal","Freezing risk","Too cold","Overheating"].map(x=><div key={x} style={{padding:12,border:"1px solid #dbe4e8",borderRadius:8}}><div style={muted}>{x}</div><strong style={{fontSize:24,color:x==="Normal"?"#166534":x==="Too cold"?"#92400e":"#991b1b"}}>{period.filter(r=>r.status===x).length}</strong></div>)}</div>
   <Table rows={shown} cols={["equipment","temperature_c","status","recorded_at_sast","notes","action_taken"]}/><button type="button" style={{...secondary,marginTop:12}} disabled={!shown.length} onClick={exportLog}>Download monthly log (CSV)</button>
  </>}</section>
 </>;
}
