"use client";

import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../../../lib/supabase";

type Staff = { id: string; full_name: string; email: string; role: string; is_active: boolean; approval_status: string; professional_category: string | null; sanc_number: string | null; rejection_reason: string | null; email_confirmed: boolean; is_admin: boolean };
type Clinic = { id: string; site_name: string; province: string | null; city: string | null; address: string | null; is_active: boolean };
type Assignment = { nurse_id: string; site_id: string; assigned_at: string };
type Directory = { staff: Staff[]; sites: Clinic[]; assignments: Assignment[] };
type DataRow = Record<string, string | number | boolean | null>;
type Tab = "home" | "staff" | "approval" | "clinics" | "allocation" | "roles" | "catalogue" | "schedule" | "reports" | "stock" | "settings";
const modules: {key: Tab; icon: string; title: string; description: string}[] = [
  {key:"staff",icon:"👥",title:"Healthcare Worker Register",description:"View and correct professional registration numbers"},
  {key:"approval",icon:"✅",title:"Healthcare Worker Approval",description:"Approve or reject pending applications"},
  {key:"clinics",icon:"🏥",title:"Clinic Register",description:"Register and edit participating clinics"},
  {key:"allocation",icon:"🔗",title:"Clinic Allocation",description:"Assign and remove clinic access"},
  {key:"roles",icon:"🛡️",title:"Roles and Permissions",description:"Review shared account roles and access"},
  {key:"catalogue",icon:"💉",title:"Vaccine Catalogue",description:"Correct product names and ICNs; review vial rules"},
  {key:"schedule",icon:"📅",title:"EPI Schedule",description:"Children needing follow-up, upcoming and recorded vaccinations"},
  {key:"reports",icon:"📊",title:"National Reports",description:"Usage, age and gender, monthly trends and cold-chain monitoring"},
  {key:"stock",icon:"📦",title:"National Stock Overview",description:"Vaccine inventory across clinics"},
  {key:"settings",icon:"⚙️",title:"System Settings",description:"Review account and configuration status"},
];
const ui: Record<string,CSSProperties> = {
  main:{minHeight:"100vh",background:"#f5f8fa",color:"#183646",fontFamily:"Arial,sans-serif"},
  header:{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:12,padding:"20px 5%",background:"white",borderBottom:"1px solid #e2e8f0"},
  wrap:{maxWidth:1400,margin:"auto",padding:24},
  banner:{background:"linear-gradient(135deg,#075762,#1599a7)",color:"white",padding:28,borderRadius:18,marginBottom:24},
  grid:{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,240px),1fr))",gap:16,margin:"18px 0 32px"},
  card:{padding:22,border:"1px solid #dce5e9",borderRadius:15,background:"white",textAlign:"left",color:"#183646",cursor:"pointer",fontFamily:"inherit"},
  panel:{background:"white",border:"1px solid #dce5e9",padding:20,borderRadius:14,marginBottom:18},
  btn:{padding:"10px 16px",border:0,borderRadius:8,background:"#087e89",color:"white",cursor:"pointer",fontWeight:600,fontSize:14},
  secondary:{padding:"10px 16px",border:"1px solid #b9cdd3",borderRadius:8,background:"white",color:"#075762",cursor:"pointer",fontWeight:600,fontSize:14},
  danger:{padding:"10px 16px",border:"1px solid #f2b5b5",borderRadius:8,background:"#fff5f5",color:"#a32121",cursor:"pointer",fontWeight:600,fontSize:14},
  field:{width:"100%",padding:11,border:"1px solid #cbd5e1",borderRadius:8,boxSizing:"border-box",color:"#183646",background:"white",fontSize:14},
  label:{display:"block",fontSize:13,fontWeight:600,marginBottom:5},
  row:{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"},
  table:{width:"100%",borderCollapse:"collapse",fontSize:14,textAlign:"left"},
  cell:{padding:12,borderBottom:"1px solid #e2e8f0",verticalAlign:"top",textAlign:"left"},
  muted:{color:"#64748b",fontSize:14,lineHeight:1.6},
};
const empty: Directory={staff:[],sites:[],assignments:[]};
const blankClinic={site_name:"",province:"",city:"",address:""};
const provinces=["Eastern Cape","Free State","Gauteng","KwaZulu-Natal","Limpopo","Mpumalanga","Northern Cape","North West","Western Cape"];
function dateToday(){const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Johannesburg",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());return `${parts.find(x=>x.type==="year")?.value}-${parts.find(x=>x.type==="month")?.value}-${parts.find(x=>x.type==="day")?.value}`;}
function display(value:DataRow[string] | undefined){return value==null?"—":typeof value==="boolean"?(value?"Yes":"No"):String(value);}
function Table({columns,rows}:{columns:[string,string][];rows:DataRow[]}){return <div style={{overflowX:"auto"}}><table style={ui.table}><thead><tr>{columns.map(([key,label])=><th key={key} style={ui.cell}>{label}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{columns.map(([key])=><td key={key} style={ui.cell}>{display(r[key])}</td>)}</tr>)}</tbody></table>{rows.length===0&&<p style={ui.muted}>No records found.</p>}</div>;}

export default function AdminDashboardPage(){
  const router=useRouter();
  const [tab,setTab]=useState<Tab>("home");
  const [directory,setDirectory]=useState<Directory>(empty);
  const [email,setEmail]=useState("");
  const [loading,setLoading]=useState(true);
  const [allowed,setAllowed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [search,setSearch]=useState("");
  const [staffId,setStaffId]=useState("");
  const [pendingAllocationId,setPendingAllocationId]=useState("");
  const [staffView,setStaffView]=useState<"approved"|"pending">("approved");
  const [stockDiag,setStockDiag]=useState<Record<string,number>|null>(null);
  const [stockReady,setStockReady]=useState(false);
  const [stockLoadedAt,setStockLoadedAt]=useState("");
  const [productEdit,setProductEdit]=useState<DataRow|null>(null);
  const [productName,setProductName]=useState("");
  const [productIcn,setProductIcn]=useState("");
  const [productReason,setProductReason]=useState("");
  const [siteId,setSiteId]=useState("");
  const [reviewId,setReviewId]=useState("");
  const [verified,setVerified]=useState(false);
  const [reason,setReason]=useState("");
  const [editId,setEditId]=useState("");
  const [clinic,setClinic]=useState(blankClinic);
  const [rows,setRows]=useState<DataRow[]>([]);
  const [month,setMonth]=useState(()=>dateToday().slice(0,7));
  const [reportProvince,setReportProvince]=useState("");
  const [reportSite,setReportSite]=useState("");
  const [groupBy,setGroupBy]=useState<"clinic"|"province"|"national">("clinic");
  const [reportReady,setReportReady]=useState(false);
  const [reportMode,setReportMode]=useState<ReportMode>("summary");
  const [registrationEdit,setRegistrationEdit]=useState<Staff|null>(null);
  const [registrationNumber,setRegistrationNumber]=useState("");
  const [registrationReason,setRegistrationReason]=useState("");
  const [registrationVerified,setRegistrationVerified]=useState(false);
  function clearReport(){setRows([]);setReportReady(false);setError("");}
  function beginRegistration(s:Staff){setRegistrationEdit(s);setRegistrationNumber(s.sanc_number||"");setRegistrationReason("");setRegistrationVerified(false);setError("");setMessage("");}
  async function saveRegistration(e:FormEvent){
    e.preventDefault();if(busy||!registrationEdit||!registrationVerified)return;
    setBusy(true);setError("");setMessage("");
    try{
      const {error:e}=await supabase.rpc("epi_admin_update_registration",{p_staff_id:registrationEdit.id,p_registration_number:registrationNumber,p_expected_old:registrationEdit.sanc_number,p_reason:registrationReason,p_verified:registrationVerified});
      if(e)throw new Error(e.message);
      setRegistrationEdit(null);setMessage("Registration number saved. Approval and role are unchanged.");
      try{await refresh();}catch{setError("Saved, but directory refresh failed. Reload before editing again.");}
    }catch(e){setError(e instanceof Error?e.message:"Unable to save registration number");}finally{setBusy(false);}
  }

  async function rpc(action:string,payload:Record<string,unknown>={}){
    const {data,error:e}=await supabase.rpc("epi_admin_portal",{p_action:action,p_payload:payload});
    if(e)throw new Error(e.message);
    return data;
  }
  async function refresh(){setDirectory(await rpc("directory") as Directory);}
  useEffect(()=>{
    let stopped=false;
    async function init(){
      try{
        const {data,error:e}=await supabase.auth.getUser();
        if(stopped)return;
        if(e||!data.user){router.replace("/admin/login");return;}
        const {data:isAdmin,error:roleError}=await supabase.rpc("dt_is_super_admin");
        if(stopped)return;
        if(roleError||isAdmin!==true){router.replace("/admin/login");return;}
        const d=await rpc("directory") as Directory;
        if(stopped)return;
        setDirectory(d);setEmail(data.user.email||"");setAllowed(true);
      }catch(e){if(!stopped)setError(e instanceof Error?e.message:"Unable to load administration");}
      finally{if(!stopped)setLoading(false);}
    }
    void init();return()=>{stopped=true;};
  },[router]);
  async function logout(){
    const {error:e}=await supabase.auth.signOut();
    if(e){setError(e.message);return;}
    setAllowed(false);localStorage.removeItem("epi_selected_site_id");router.replace("/admin/login");
  }
  async function open(next:Tab, preselectStaff="", pendingId=""){
    if(busy)return;
    setTab(next);setSearch("");setRows([]);setError("");setMessage("");setReviewId("");setVerified(false);setReason("");setEditId("");setClinic(blankClinic);setRegistrationEdit(null);setReportReady(false);setStaffId(preselectStaff);setSiteId("");setPendingAllocationId(pendingId);setStaffView("approved");setStockDiag(null);setProductEdit(null);
    if(next==="catalogue"||next==="stock"){
      setBusy(true);
      try{if(next==="stock"){setStockReady(false);setStockLoadedAt("");await refresh();}const result=await rpc(next);if(!Array.isArray(result))throw new Error("Unexpected module response");setRows(result as DataRow[]);if(next==="stock"){setStockLoadedAt(new Date().toLocaleString("en-ZA",{timeZone:"Africa/Johannesburg"}));setStockReady(true);setStockDiag(await rpc("stock_diagnostics") as Record<string,number>);}}catch(e){setError(e instanceof Error?e.message:"Unable to load module");}finally{setBusy(false);}
    }
  }
  async function mutate(action:string,payload:Record<string,unknown>,success:string){
    if(busy)return false;
    setBusy(true);setError("");setMessage("");
    try{await rpc(action,payload);setMessage(success);}catch(e){setError(e instanceof Error?e.message:"Action failed");setBusy(false);return false;}
    try{await refresh();}catch(e){setError("Saved, but refresh failed. Reload the page before making further changes.");}
    finally{setBusy(false);}
    return true;
  }
  async function report(e:FormEvent){
    e.preventDefault();if(busy)return;setBusy(true);clearReport();
    try{const scope={p_month:month+"-01",p_province:reportProvince||null,p_site_id:reportSite||null};
      const name=reportMode==="summary"?"epi_admin_monthly_usage":reportMode==="cold"?"epi_admin_cold_chain_report":"epi_admin_usage_analytics";
      const {data,error:e}=await supabase.rpc(name,reportMode==="cold"?scope:{...scope,p_group_by:groupBy});if(e)throw new Error(e.message);if(!Array.isArray(data))throw new Error("Unexpected report response");setRows(data as DataRow[]);setReportReady(true);}
    catch(e){setError(e instanceof Error?e.message:"Unable to load report");}finally{setBusy(false);}
  }
  function exportCsv(){
    if(!rows.length)return;
    const keys=Object.keys(rows[0]);
    const quote=(x:unknown)=>{let s=String(x??"");if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    const csv=[keys.map(quote).join(","),...rows.map(r=>keys.map(k=>quote(r[k])).join(","))].join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=tab==="reports"?`epi-usage-${month}-${groupBy}.csv`:`epi-${tab}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const eligible=directory.staff.filter(s=>!s.is_admin&&["nurse","healthcare_worker"].includes(s.role.trim().toLowerCase())&&(s.approval_status==="pending"||(s.approval_status==="approved"&&s.is_active===true)));
  const approved=eligible.filter(s=>s.approval_status==="approved"&&s.is_active===true);
  const pending=eligible.filter(s=>s.approval_status==="pending");
  const allocationStaff=[...approved,...pending.filter(s=>s.id===pendingAllocationId)];
  const activeSites=directory.sites.filter(s=>s.is_active===true);
  const match=(...values:(string|null|undefined)[])=>values.some(v=>(v||"").toLowerCase().includes(search.toLowerCase()));
  const nameOf=(id:string)=>directory.sites.find(s=>s.id===id)?.site_name||id;
  const selected=eligible.find(s=>s.id===reviewId);
  const selectedAssignments=directory.assignments.filter(a=>a.nurse_id===staffId);
  const staffRows=(staffView==="pending"?pending:approved).filter(s=>match(s.full_name,s.email,s.role,s.approval_status,s.sanc_number));
  const roleRows=directory.staff.filter(s=>s.approval_status==="approved"&&s.is_active===true&&(s.is_admin||approved.some(w=>w.id===s.id))&&match(s.full_name,s.email,s.role,s.sanc_number));
  const reportProvinces=Array.from(new Set([...provinces,...directory.sites.map(s=>s.province?.trim()||"Not recorded")])).sort();
  const reportSites=directory.sites.filter(s=>!reportProvince||(s.province?.trim()||"Not recorded").toLowerCase()===reportProvince.toLowerCase());
  const reportColumns:[string,string][]=[["month","Month"],...(groupBy!=="national"?[["province","Province"] as [string,string]]:[]),...(groupBy==="clinic"?[["site_name","Clinic"] as [string,string]]:[]),["icn","ICN"],["vaccine","Vaccine"],["funding_source","Funding"],["administration_records","Records"],["doses","Doses administered"]];
  const current=modules.find(m=>m.key===tab);
  if(loading)return <main style={{padding:40}}>Verifying administrator access…</main>;
  if(!allowed)return <main style={{padding:40}}><h2>Access unavailable</h2><p role="alert">{error||"Administrator sign in required."}</p><a href="/admin/login">Return to administrator login</a></main>;
  return <main style={ui.main}>
    <header style={ui.header}><h1 style={{fontSize:28,margin:0}}>DoseTrack <span style={{color:"#087e89"}}>EPI</span></h1><div style={ui.row}><button style={ui.secondary} disabled={busy} onClick={()=>void open("home")}>Dashboard</button><button style={ui.btn} onClick={()=>void logout()}>Sign Out</button></div></header>
    <div style={ui.wrap}>
      <section style={ui.banner}><p style={{fontSize:12,letterSpacing:2}}>EXPANDED PROGRAMME ON IMMUNISATION</p><h1 style={{color:"white",margin:"10px 0"}}>Super Administrator Dashboard</h1><p>{email}</p><p>National programme administration</p></section>
      {error&&<p role="alert" style={{...ui.panel,color:"#a32121",background:"#fff5f5"}}>{error}</p>}
      {message&&<p role="status" style={{...ui.panel,color:"#086b42"}}>{message}</p>}
      {tab==="home"?<>
        <div style={ui.grid}>{[["Approved active healthcare workers",approved.length],["Pending approval",pending.length],["Active clinics",activeSites.length],["Clinic allocations",directory.assignments.length]].map(([label,n])=><div style={ui.panel} key={label}><div style={ui.muted}>{label}</div><h2>{n}</h2></div>)}</div>
        {[["Healthcare Worker and Clinic Management",modules.slice(0,5)],["Programme Administration",modules.slice(5)]].map(([title,list])=><section key={String(title)}><h2>{String(title)}</h2><div style={ui.grid}>{(list as typeof modules).map(m=><button key={m.key} style={ui.card} onClick={()=>void open(m.key)} disabled={busy}><div style={{fontSize:28}}>{m.icon}</div><h3>{m.title}</h3><p style={ui.muted}>{m.description}</p><span style={{color:"#087e89",fontWeight:600}}>Open module →</span></button>)}</div></section>)}
      </>:<>
        <div style={{...ui.row,marginBottom:16}}><button style={ui.secondary} disabled={busy} onClick={()=>void open("home")}>← Back to dashboard</button><h2>{current?.title}</h2></div>
        {busy&&<p role="status">Loading or saving…</p>}
        {(tab==="staff"||tab==="roles"||tab==="clinics"||tab==="catalogue")&&<input style={{...ui.field,marginBottom:18}} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search records" aria-label="Search records"/>}
        {tab==="staff"&&<section style={ui.panel}>
          <div style={ui.row}><button style={staffView==="approved"?ui.btn:ui.secondary} disabled={busy} onClick={()=>{setStaffView("approved");setRegistrationEdit(null);}}>Approved active ({approved.length})</button><button style={staffView==="pending"?ui.btn:ui.secondary} disabled={busy} onClick={()=>{setStaffView("pending");setRegistrationEdit(null);}}>Pending ({pending.length})</button></div><p style={ui.muted}>Rejected and inactive accounts are excluded. Historical records remain in Supabase.</p>
          {registrationEdit&&<form style={{...ui.panel,background:"#f0f9fa"}} onSubmit={saveRegistration}>
            <h3>Correct professional registration number</h3><p>{registrationEdit.full_name} — {registrationEdit.email}</p><p>Current number: {registrationEdit.sanc_number||"Not recorded"}</p>
            <label><span style={ui.label}>New registration number</span><input style={ui.field} required maxLength={100} value={registrationNumber} onChange={e=>setRegistrationNumber(e.target.value)} disabled={busy}/></label>
            <label><span style={{...ui.label,marginTop:12}}>Reason for correction</span><textarea style={ui.field} required maxLength={1000} value={registrationReason} onChange={e=>setRegistrationReason(e.target.value)} disabled={busy}/></label>
            <p><label><input type="checkbox" checked={registrationVerified} onChange={e=>setRegistrationVerified(e.target.checked)} disabled={busy}/> I have independently verified the corrected number with the relevant professional regulator.</label></p>
            <p style={ui.muted}>This updates the shared DoseTrack staff profile, including Family Planning. It does not approve, reactivate or change the role of this worker. The correction is audited.</p>
            <div style={ui.row}><button style={ui.btn} disabled={busy||!registrationVerified||!registrationNumber.trim()||!registrationReason.trim()}>Save registration number</button><button type="button" style={ui.secondary} disabled={busy} onClick={()=>setRegistrationEdit(null)}>Cancel</button></div>
          </form>}
          <div style={{overflowX:"auto"}}><table style={ui.table}><thead><tr>{["Name","Email","Profession","Registration no.","Status","Email verified","Active","Action"].map(h=><th key={h} style={ui.cell}>{h}</th>)}</tr></thead><tbody>{staffRows.map(s=><tr key={s.id}>{[s.full_name,s.email,s.professional_category,s.sanc_number,s.approval_status,s.email_confirmed,s.is_active].map((v,i)=><td key={i} style={ui.cell}>{display(v)}</td>)}<td style={ui.cell}>{eligible.some(w=>w.id===s.id)?<button style={ui.secondary} disabled={busy} onClick={()=>{beginRegistration(s);window.scrollTo({top:0,behavior:"smooth"});}}>Edit</button>:"—"}</td></tr>)}</tbody></table>{!staffRows.length&&<p>No records found.</p>}</div>
          <button style={ui.btn} disabled={busy} onClick={()=>void open("approval")}>Review pending applications</button>
        </section>}
        {tab==="approval"&&<section style={ui.panel}><p style={ui.muted}>Verify professional registration with the relevant regulator. Assign an active clinic before approving a verified email account. Changes affect the shared DoseTrack staff profile.</p><label style={ui.label}>Pending healthcare worker</label><select style={ui.field} value={reviewId} onChange={e=>{setReviewId(e.target.value);setVerified(false);setReason("");}}><option value="">Select applicant ({pending.length})</option>{pending.map(s=><option value={s.id} key={s.id}>{s.full_name} — {s.email}</option>)}</select>{selected&&selected.approval_status==="pending"&&<div style={{marginTop:18}}><h3>{selected.full_name}</h3><p>Email verified: {selected.email_confirmed?"Yes":"No"}</p><p>Profession: {selected.professional_category||"Not recorded"} | Registration: {selected.sanc_number||"Not recorded"}</p><p>Assigned clinics: {directory.assignments.filter(a=>a.nurse_id===selected.id).map(a=>nameOf(a.site_id)).join(", ")||"None"}</p><button style={ui.secondary} disabled={busy} onClick={()=>{void open("allocation",selected.id,selected.id);}}>Allocate clinic</button><p><label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I have independently verified this worker’s professional registration.</label></p><button style={ui.btn} disabled={busy||!verified||!selected.email_confirmed||!directory.assignments.some(a=>a.nurse_id===selected.id&&activeSites.some(s=>s.id===a.site_id))} onClick={()=>void mutate("approve",{staff_id:selected.id,registration_verified:verified},"Healthcare worker approved.")}>Approve healthcare worker</button><hr style={{margin:"24px 0",border:0,borderTop:"1px solid #e2e8f0"}}/><label style={ui.label}>Reason for rejection</label><textarea style={ui.field} value={reason} onChange={e=>setReason(e.target.value)} /><button style={ui.danger} disabled={busy||!reason.trim()} onClick={()=>{if(window.confirm("Reject this pending application in the shared DoseTrack account register?"))void mutate("reject",{staff_id:selected.id,reason},"Application rejected.");}}>Reject application</button></div>}</section>}
        {tab==="clinics"&&<><form style={ui.panel} onSubmit={async e=>{e.preventDefault();if(await mutate(editId?"update_clinic":"create_clinic",{...clinic,site_id:editId||undefined},"Clinic saved.")){setClinic(blankClinic);setEditId("");}}}><h3>{editId?"Edit clinic":"Register clinic"}</h3><p style={ui.muted}>This is the shared clinic master register.</p><div style={ui.grid}>{([["site_name","Clinic name"],["city","City"],["address","Address"]] as const).map(([key,label])=><label key={key}><span style={ui.label}>{label}</span><input required={key==="site_name"} style={ui.field} value={clinic[key]} onChange={e=>setClinic({...clinic,[key]:e.target.value})}/></label>)}<label><span style={ui.label}>Province</span><select style={ui.field} value={clinic.province} onChange={e=>setClinic({...clinic,province:e.target.value})}><option value="">Select province</option>{Array.from(new Set([...provinces,...(clinic.province?[clinic.province]:[])])).map(p=><option key={p}>{p}</option>)}</select></label></div><div style={ui.row}><button style={ui.btn} disabled={busy}>Save clinic</button>{editId&&<button type="button" style={ui.secondary} onClick={()=>{setEditId("");setClinic(blankClinic);}}>Cancel editing</button>}</div></form><section style={ui.panel}><h3>Clinic register ({directory.sites.length})</h3><div style={{overflowX:"auto"}}><table style={ui.table}><thead><tr>{["Clinic","Province","City","Active","Action"].map(v=><th style={ui.cell} key={v}>{v}</th>)}</tr></thead><tbody>{directory.sites.filter(s=>match(s.site_name,s.province,s.city)).map(s=><tr key={s.id}><td style={ui.cell}>{s.site_name}</td><td style={ui.cell}>{s.province}</td><td style={ui.cell}>{s.city}</td><td style={ui.cell}>{s.is_active?"Yes":"No"}</td><td style={ui.cell}><button style={ui.secondary} disabled={busy} onClick={()=>{setEditId(s.id);setClinic({site_name:s.site_name,city:s.city||"",province:s.province||"",address:s.address||""});window.scrollTo({top:0,behavior:"smooth"});}}>Edit</button></td></tr>)}</tbody></table></div></section></>}
        {tab==="allocation"&&<section style={ui.panel}><p style={ui.muted}>Only approved active workers are listed. A pending applicant is available here only when opened from the approval workflow. Changes use the shared clinic allocation table.</p><div style={ui.grid}><label><span style={ui.label}>Healthcare worker</span><select style={ui.field} value={staffId} onChange={e=>setStaffId(e.target.value)}><option value="">Select healthcare worker</option>{allocationStaff.map(s=><option value={s.id} key={s.id}>{s.full_name} ({s.approval_status})</option>)}</select></label><label><span style={ui.label}>Clinic</span><select style={ui.field} value={siteId} onChange={e=>setSiteId(e.target.value)}><option value="">Select active clinic</option>{activeSites.map(s=><option key={s.id} value={s.id}>{s.site_name} — {s.city||s.province||""}</option>)}</select></label></div><button style={ui.btn} disabled={busy||!allocationStaff.some(s=>s.id===staffId)||!siteId} onClick={()=>void mutate("assign",{staff_id:staffId,site_id:siteId},"Clinic allocated.")}>Allocate healthcare worker</button><h3>Current allocations</h3>{staffId&&selectedAssignments.length===0&&<p>No clinics assigned.</p>}{selectedAssignments.map(a=><div key={a.site_id} style={{...ui.row,padding:"12px 0",borderBottom:"1px solid #e2e8f0",justifyContent:"space-between"}}><span>{nameOf(a.site_id)}</span><button style={ui.danger} disabled={busy} onClick={()=>{if(window.confirm("Remove this shared clinic allocation?"))void mutate("unassign",{staff_id:staffId,site_id:a.site_id},"Clinic allocation removed.");}}>Remove</button></div>)}<p><button style={ui.secondary} disabled={busy} onClick={()=>void open("approval")}>Return to approvals</button></p></section>}
        {tab==="roles"&&<section style={ui.panel}><p style={ui.muted}>Active approved healthcare workers and administrators only. Clinical access is managed through clinic allocation. Shared role changes and administrator promotion are not enabled here.</p><Table columns={[["full_name","Name"],["email","Email"],["role","Stored role"],["is_admin","Administrator"],["approval_status","Approval"],["is_active","Active"]]} rows={roleRows}/><h3>Manage clinical access</h3><div style={{overflowX:"auto"}}><table style={ui.table}><thead><tr><th style={ui.cell}>Worker</th><th style={ui.cell}>Assigned clinics</th><th style={ui.cell}>Action</th></tr></thead><tbody>{approved.filter(s=>match(s.full_name,s.email,s.sanc_number)).map(s=><tr key={s.id}><td style={ui.cell}>{s.full_name}</td><td style={ui.cell}>{directory.assignments.filter(a=>a.nurse_id===s.id).map(a=>nameOf(a.site_id)).join(", ")||"None"}</td><td style={ui.cell}><button style={ui.secondary} disabled={busy} onClick={()=>void open("allocation",s.id)}>Manage clinic access</button></td></tr>)}</tbody></table></div></section>}
        {tab==="catalogue"&&<section style={ui.panel}>
          <p style={ui.muted}>Correct product identity only (name and ICN). Changes affect labels in historical reports. Do not repurpose a product for a different vaccine. Activation, dose counts and vial rules require separate clinical validation.</p>
          {productEdit&&<form style={ui.panel} onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError("");setMessage("");try{await rpc("update_catalogue_identity",{product_id:productEdit.id,expected_name:productEdit.name,expected_icn:productEdit.icn,name:productName,icn:productIcn,reason:productReason});setProductEdit(null);setMessage("Product identity saved.");try{setRows(await rpc("catalogue") as DataRow[]);}catch{setError("Saved, but refresh failed. Reopen the catalogue.");}}catch(e){setError(e instanceof Error?e.message:"Unable to save product");}finally{setBusy(false);}}}>
            <h3>Correct catalogue identity</h3><label style={ui.label}>Product name<input style={ui.field} required maxLength={200} value={productName} onChange={e=>setProductName(e.target.value)} disabled={busy}/></label><label style={ui.label}>ICN<input style={ui.field} maxLength={100} value={productIcn} onChange={e=>setProductIcn(e.target.value)} disabled={busy}/></label><label style={ui.label}>Reason for correction<textarea style={ui.field} required maxLength={1000} value={productReason} onChange={e=>setProductReason(e.target.value)} disabled={busy}/></label><div style={ui.row}><button style={ui.btn} disabled={busy||!productName.trim()||!productReason.trim()}>Save correction</button><button type="button" style={ui.secondary} disabled={busy} onClick={()=>setProductEdit(null)}>Cancel</button></div>
          </form>}
          <p>Active products: {rows.filter(r=>r.active===true).length} / {rows.length}</p>
          <div style={{overflowX:"auto"}}><table style={ui.table}><thead><tr>{["ICN","Product","Stock unit","Doses/unit","Active","Open vial minutes","Vial rules verified","Reference","Action"].map(h=><th key={h} style={ui.cell}>{h}</th>)}</tr></thead><tbody>{rows.filter(r=>match(String(r.name||""),String(r.icn||""))).map(r=><tr key={String(r.id)}>{[r.icn,r.name,r.stock_unit,r.doses_per_unit,r.active,r.open_vial_minutes,r.vial_rules_verified,r.vial_rules_reference].map((v,i)=><td key={i} style={ui.cell}>{display(v)}</td>)}<td style={ui.cell}><button style={ui.secondary} disabled={busy} onClick={()=>{setProductEdit(r);setProductName(String(r.name||""));setProductIcn(String(r.icn||""));setProductReason("");window.scrollTo({top:0,behavior:"smooth"});}}>Edit</button></td></tr>)}</tbody></table></div><button style={ui.secondary} disabled={busy||!rows.length} onClick={exportCsv}>Export catalogue CSV</button></section>}
        {tab==="schedule"&&<AdminScheduleTracker sites={directory.sites}/>}
        {tab==="reports"&&<section style={ui.panel}>
          <h3>National reporting centre</h3>
          <div style={{...ui.row,marginBottom:18}}>{adminReportModes.map(([value,label])=><button key={value} type="button" style={reportMode===value?ui.btn:ui.secondary} disabled={busy} aria-pressed={reportMode===value} onClick={()=>{setReportMode(value);clearReport();}}>{label}</button>)}</div>
          <form onSubmit={report}>
            <div style={ui.grid}>
              <label><span style={ui.label}>Reporting month</span><input type="month" required max={dateToday().slice(0,7)} style={ui.field} value={month} disabled={busy} onChange={e=>{setMonth(e.target.value);clearReport();}}/></label>
              <label><span style={ui.label}>Province</span><select style={ui.field} value={reportProvince} disabled={busy} onChange={e=>{setReportProvince(e.target.value);setReportSite("");clearReport();}}><option value="">All provinces</option>{reportProvinces.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
              <label><span style={ui.label}>Clinic</span><select style={ui.field} value={reportSite} disabled={busy} onChange={e=>{setReportSite(e.target.value);clearReport();}}><option value="">All clinics</option>{reportSites.map(s=><option key={s.id} value={s.id}>{s.site_name} — {s.province||"Not recorded"}</option>)}</select></label>
              <label><span style={ui.label}>Group report by</span><select style={ui.field} value={groupBy} disabled={busy||reportMode==="cold"} onChange={e=>{setGroupBy(e.target.value as typeof groupBy);clearReport();}}><option value="clinic">Clinic</option><option value="province">Province totals</option><option value="national">Combined totals</option></select></label>
            </div>
            <div style={ui.row}><button style={ui.btn} disabled={busy}>Run report</button>{reportMode==="summary"&&<button type="button" style={ui.secondary} disabled={busy||!reportReady||!rows.length} onClick={exportCsv}>Export CSV</button>}</div>
          </form>
          {reportReady&&reportMode==="summary"&&<><div style={ui.grid}>{[["Total doses administered",rows.reduce((sum,r)=>sum+Number(r.doses||0),0)],["Administration records",rows.reduce((sum,r)=>sum+Number(r.administration_records||0),0)]].map(([label,n])=><div style={ui.panel} key={label}><p style={ui.muted}>{label}</p><h2>{n}</h2></div>)}</div><p><strong>{month}</strong> | {reportProvince||"All provinces"} | {reportSite?nameOf(reportSite):"All clinics"}</p><Table columns={reportColumns} rows={rows}/>{!rows.length&&<p>No vaccine administrations were recorded for this selection.</p>}</>}
          {reportReady&&reportMode!=="summary"&&<AdminAnalytics key={`${reportMode}:${month}:${reportProvince}:${reportSite}:${groupBy}`} mode={reportMode} rows={rows} month={month} province={reportProvince||"All provinces"} clinic={reportSite?nameOf(reportSite):"All clinics"} groupBy={groupBy}/>}
          {!reportReady&&!busy&&<p style={ui.muted}>Select your month and reporting scope, then run the report.</p>}
          {reportMode!=="cold"&&<p style={ui.muted}>Usage is the quantity of recorded administrations during the selected calendar month (South African local time). This is not stock received, stock wasted, unique patients or population coverage. Clinics with no recorded administrations do not appear in the detail rows. Historical records use the clinic’s current province. No patient identifiers are returned.</p>}
        </section>}
        {tab==="stock"&&<NationalStockOverview sites={directory.sites} rows={rows} busy={busy} ready={stockReady} loadedAt={stockLoadedAt} diagnostics={stockDiag} refresh={()=>void open("stock")}/>}
        {tab==="settings"&&<section style={ui.panel}><h3>Current configuration</h3><p>Signed-in administrator: {email}</p><p>Approved active healthcare workers: {approved.length}</p><p>Pending applications: {pending.length}</p><p>Active approved administrators: {directory.staff.filter(s=>s.is_admin&&s.is_active&&s.approval_status==="approved").length}</p><p>Active clinic records: {activeSites.length}</p><p>Clinical portal: <a href="/dashboard">/dashboard</a></p><p>Authentication, staff and clinics: shared DoseTrack records</p><p>EPI clinical records and stock: separate EPI tables</p><p style={ui.muted}>Configuration summary. No credentials or privileged role settings are exposed.</p><button style={ui.secondary} disabled={busy} onClick={async()=>{setBusy(true);setError("");setMessage("");try{await refresh();setMessage("Configuration refreshed.");}catch(e){setError(e instanceof Error?e.message:"Refresh failed");}finally{setBusy(false);}}}>Refresh configuration</button></section>}
      </>}
      <footer style={{...ui.muted,textAlign:"center",padding:20}}>DoseTrack EPI | National Administration</footer>
    </div>
  </main>;
}


type ReportMode="summary"|"weekly"|"demographic"|"trend"|"cold";
const adminReportModes:[ReportMode,string][]=[["summary","Monthly usage"],["weekly","Weekly KESS usage"],["demographic","Age & gender"],["trend","12-month trends"],["cold","Cold chain"]];
const adminAges=["0–<1 year","1–5 years","6–10 years","11 years","12–16 years","17–19 years","20+ years","Unknown"];
const adminGenders=["Male","Female","Other","Unknown"];
const adminStatuses=["Normal","Too cold","Freezing risk","Overheating","Invalid / missing"];
const sval=(v:unknown)=>v==null?"":String(v);
const nval=(v:unknown)=>Number(v)||0;
const adminDose=(r:DataRow)=>nval(r.doses_administered);
function adminMonths(month:string){const [y,m]=month.split("-").map(Number);return Array.from({length:12},(_,i)=>new Date(Date.UTC(y,m-12+i,1)).toISOString().slice(0,7));}
function adminReportCsv(filename:string,rows:DataRow[],columns:[string,string][],metadata:DataRow){
 const cols:[string,string][]=[...columns,...Object.keys(metadata).map(k=>[k,k.replace(/_/g," ")] as [string,string])];
 const q=(x:unknown)=>{let v=sval(x);if(typeof x!=="number"&&/^[\s]*[=+\-@\t\r]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';};
 const csv=[cols.map(([,l])=>q(l)).join(","),...rows.map(r=>cols.map(([k])=>q(({...r,...metadata})[k])).join(","))].join("\r\n");
 const url=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function AdminAnalytics({mode,rows,month,province,clinic,groupBy}:{mode:Exclude<ReportMode,"summary">;rows:DataRow[];month:string;province:string;clinic:string;groupBy:string}){
 const [product,setProduct]=useState("");const [age,setAge]=useState("");const [gender,setGender]=useState("");const [funding,setFunding]=useState("");const [equipment,setEquipment]=useState("");const [status,setStatus]=useState("");
 const products=Array.from(new Map(rows.map(r=>[sval(r.product_id),sval(r.product_name)]))).sort((a,b)=>a[1].localeCompare(b[1]));
 const funds=Array.from(new Set(rows.map(r=>sval(r.funding_source)))).sort();
 const equipmentOptions=Array.from(new Map(rows.map(r=>[JSON.stringify([r.site_id,r.equipment]),`${sval(r.site_name)} · ${sval(r.equipment)}`]))).sort((a,b)=>a[1].localeCompare(b[1]));
 const months=adminMonths(month);
 const filtered=rows.filter(r=>!product||r.product_id===product).filter(r=>!age||r.age_group===age).filter(r=>!gender||r.gender===gender).filter(r=>!funding||r.funding_source===funding);
 const current=filtered.filter(r=>r.report_month===month);
 const scopeCols:[string,string][]=groupBy==="national"?[]:groupBy==="province"?[["province","Province"]]:[["province","Province"],["site_name","Clinic"]];
 const productCols:[string,string][]=[["icn","ICN"],["product_name","Vaccine / medication"],["dose_number","Dose number"],["funding_source","Funding"]];
 const map=new Map<string,DataRow>();
 const isTrend=mode==="trend";
 for(const r of (isTrend?filtered:current)){
   const key=JSON.stringify([r.site_id,r.province,r.product_id,r.dose_number,r.funding_source,...(mode==="demographic"?[r.age_group]:[])]);
   const seed:DataRow={province:r.province,site_name:r.site_name,icn:r.icn,product_name:r.product_name,dose_number:r.dose_number,funding_source:r.funding_source,report_month:month,total:0};
   if(mode==="weekly")for(let i=1;i<=5;i++)seed[`week_${i}`]=0;
   if(mode==="demographic"){seed.age_group=r.age_group;for(const g of adminGenders)seed[g]=0;}
   if(isTrend)for(const m of months)seed[m]=0;
   const out=map.get(key)||seed;const column=mode==="weekly"?`week_${r.week_number}`:mode==="demographic"?(adminGenders.includes(sval(r.gender))?sval(r.gender):"Unknown"):sval(r.report_month);
   out[column]=nval(out[column])+adminDose(r);out.total=nval(out.total)+adminDose(r);map.set(key,out);
 }
 let tableRows=Array.from(map.values()).sort((a,b)=>sval(a.province).localeCompare(sval(b.province))||sval(a.site_name).localeCompare(sval(b.site_name))||sval(a.product_name).localeCompare(sval(b.product_name))||nval(a.dose_number)-nval(b.dose_number)||adminAges.indexOf(sval(a.age_group))-adminAges.indexOf(sval(b.age_group)));
 let columns:[string,string][]=[...scopeCols,...(!isTrend?[["report_month","Month"] as [string,string]]:[]),...productCols,...(mode==="weekly"?Array.from({length:5},(_,i)=>[`week_${i+1}`,`Week ${i+1}`] as [string,string]):mode==="demographic"?[["age_group","Age group"] as [string,string],...adminGenders.map(g=>[g,g] as [string,string])]:months.map(m=>[m,m] as [string,string])),["total","Total"]];
 const coldRows=rows.filter(r=>!equipment||JSON.stringify([r.site_id,r.equipment])===equipment).filter(r=>!status||r.status===status);
 if(mode==="cold"){
   columns=[["province","Province"],["site_name","Clinic"],["equipment","Fridge / equipment"],["temperature_c","Temperature °C"],["status","Status"],["recorded_local","Recorded (SAST)"],["notes","Observations"],["action_taken","Corrective action"]];
   tableRows=coldRows.map(r=>({...r,recorded_local:new Date(sval(r.recorded_at)).toLocaleString("en-ZA",{timeZone:"Africa/Johannesburg"})}));
 }
 const total=current.reduce((n,r)=>n+adminDose(r),0);
 const monthlyTotals=months.map(m=>({m,n:filtered.filter(r=>r.report_month===m).reduce((n,r)=>n+adminDose(r),0)}));const peak=Math.max(1,...monthlyTotals.map(x=>x.n));
 const select=(label:string,value:string,set:(v:string)=>void,opts:[string,string][]) => <label><span style={ui.label}>{label}</span><select style={ui.field} value={value} onChange={e=>set(e.target.value)}><option value="">All</option>{opts.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>;
 const opts=(a:string[]):[string,string][]=>a.map(v=>[v,v]);
 const metadata:DataRow={selected_month:month,selected_province:province,selected_clinic:clinic,grouping:mode==="cold"?"Clinic / equipment":groupBy,...(mode==="cold"?{equipment_filter:equipmentOptions.find(([v])=>v===equipment)?.[1]||"All",status_filter:status||"All"}:{product_filter:products.find(([v])=>v===product)?.[1]||"All",age_filter:age||"All",gender_filter:gender||"All",funding_filter:funding||"All"})};
 function printReport(){
   const win=window.open("","_blank","width=1100,height=800");if(!win){window.alert("Allow pop-ups or export CSV.");return;}win.opener=null;
   const esc=(v:unknown)=>sval(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]||c));
   win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>DoseTrack EPI report</title><style>@page{size:A4 landscape;margin:10mm}body{font:11px Arial}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:5px;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}@media print{button{display:none}}</style></head><body><h1>${esc(adminReportModes.find(([v])=>v===mode)?.[1])}</h1><p>${Object.entries(metadata).map(([k,v])=>esc(k+": "+v)).join(" | ")}</p><table><thead><tr>${columns.map(([,l])=>`<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>${tableRows.map(r=>`<tr>${columns.map(([k])=>`<td>${esc(r[k])}</td>`).join("")}</tr>`).join("")}</tbody></table><button onclick="window.print()">Print / Save PDF</button></body></html>`);win.document.close();win.focus();
 }
 return <div style={{marginTop:22}}><p><strong>{month}</strong> | {province} | {clinic}</p><div style={ui.grid}>{mode==="cold"?<>{select("Fridge / equipment",equipment,setEquipment,equipmentOptions)}{select("Temperature status",status,setStatus,opts(adminStatuses))}</>:<>{select("Product",product,setProduct,products)}{select("Age group",age,setAge,opts(adminAges))}{select("Gender",gender,setGender,opts(adminGenders))}{select("Funding",funding,setFunding,opts(funds))}</>}</div>
 {mode==="cold"?<><div style={ui.grid}>{adminStatuses.map(x=><div key={x} style={ui.panel}><p>{x}</p><h2 style={{color:x==="Normal"?"#15803d":x==="Overheating"||x==="Freezing risk"?"#b91c1c":"#92400e"}}>{coldRows.filter(r=>r.status===x).length}</h2></div>)}</div><p style={ui.muted}>Manual refrigerator readings; 2–8°C is the standard monitoring range. Product-specific protocols take precedence. Excursion counts are readings, not separate incidents. No automatic quarantine, release or alarms. Review observations before exporting; do not distribute personal information.</p></>:<><div style={ui.grid}><div style={ui.panel}><p>Administered quantities in selected month</p><h2>{total.toLocaleString("en-ZA")}</h2></div><div style={ui.panel}><p>Administration records</p><h2>{current.reduce((n,r)=>n+nval(r.administration_records),0).toLocaleString("en-ZA")}</h2></div></div><p style={ui.muted}>Age on administration date. Weeks: days 1–7, 8–14, 15–21, 22–28, 29–end. Draft KESS format; verify official definitions. No unique patient or coverage counts.</p></>}
 {isTrend&&<div style={{marginBottom:20}}>{monthlyTotals.map(({m,n})=><div key={m} style={{display:"grid",gridTemplateColumns:"80px 1fr 70px",gap:8,margin:"8px 0",alignItems:"center"}}><span>{m}</span><div style={{background:"#e2e8f0",height:16,borderRadius:4}}><div style={{height:16,width:`${100*n/peak}%`,background:"#087e89",borderRadius:4}}/></div><strong>{n}</strong></div>)}</div>}
 <Table columns={columns} rows={tableRows}/><div style={{...ui.row,marginTop:18}}><button type="button" style={ui.secondary} disabled={!tableRows.length} onClick={()=>adminReportCsv(`EPI-national-${month}-${mode}.csv`,tableRows,columns,metadata)}>Export Excel-compatible CSV</button><button type="button" style={ui.secondary} disabled={!tableRows.length} onClick={printReport}>Print / Save PDF</button></div></div>;
}

// Read-only stock overview. All records originate from the existing admin-only RPC.
const stockColumns:[string,string][]=[['site_name','Clinic'],['province','Province'],['product_name','Product'],['funding_source','Funding'],['stock_unit','Unit'],['closing_balance','Closing'],['available_units','Available'],['available_nominal_doses','Nominal doses'],['expired_units','Expired'],['expiring_units','Expiring'],['availability_status','Availability'],['expiry_status','Expiry']];
const comparisonColumns:[string,string][]=[['site_name','Clinic'],['province','Province'],['record_status','Records'],['lines','Matching stock lines'],['available_lines','Available'],['low_lines','Low stock'],['out_lines','Out of stock'],['unavailable_lines','Unavailable'],['review_lines','Review'],['expiring_lines','Expiring'],['expired_lines','Expired']];
function stockNumber(x:DataRow[string]|undefined):number|null {
  if(typeof x!=='number'&&typeof x!=='string')return null;
  if(typeof x==='string'&&!x.trim())return null;
  const n=Number(x);return Number.isFinite(n)?n:null;
}
function stockStatus(r:DataRow,low:number):string {
  const a=stockNumber(r.available_units), c=stockNumber(r.closing_balance);
  if(a===null||c===null||a<0||c<0||a>c)return 'Review balance';
  if(a===0)return c===0?'Out of stock':'Stock unavailable';
  return a<=low?'Low stock':'Available';
}
function expiryStatus(r:DataRow):string {
  const expired=stockNumber(r.expired_units),expiring=stockNumber(r.expiring_units);
  if(expired===null||expiring===null||expired<0||expiring<0)return 'Review expiry';
  return expired>0&&expiring>0?'Expired + expiring':expired>0?'Expired':expiring>0?'Expiring':'No expiry flags';
}
function stockCsv(rows:DataRow[],columns:[string,string][],filename:string){
  const quote=(x:unknown)=>{let s=String(x??'');if(typeof x!=='number'&&/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  const csv=[columns.map(([,label])=>quote(label)).join(','),...rows.map(r=>columns.map(([k])=>quote(r[k])).join(','))].join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function NationalStockOverview({sites,rows,busy,ready,loadedAt,diagnostics,refresh}:{sites:Clinic[];rows:DataRow[];busy:boolean;ready:boolean;loadedAt:string;diagnostics:Record<string,number>|null;refresh:()=>void}){
  const [province,setProvince]=useState('');
  const [mode,setMode]=useState<'all'|'single'|'multiple'>('all');
  const [chosen,setChosen]=useState<string[]>([]);
  const [clinicQuery,setClinicQuery]=useState('');
  const [product,setProduct]=useState('');
  const [funding,setFunding]=useState('');
  const [status,setStatus]=useState('');
  const [threshold,setThreshold]=useState(5);
  const [view,setView]=useState<'detail'|'compare'>('detail');
  const provinceOf=(s:Clinic)=>s.province?.trim()||'Not recorded';
  const provinceOptions=Array.from(new Set(sites.map(provinceOf))).sort();
  const eligible=sites.filter(s=>!province||provinceOf(s)===province).sort((a,b)=>a.site_name.localeCompare(b.site_name));
  const eligibleIds=new Set(eligible.map(s=>s.id));
  const effective=mode==='all'?eligible.map(s=>s.id):chosen.filter(id=>eligibleIds.has(id));
  const selection=new Set(effective);
  const scoped=rows.filter(r=>selection.has(String(r.site_id)));
  const products=Array.from(new Set(scoped.map(r=>String(r.product_name??'')).filter(Boolean))).sort();
  const filtered=scoped.map(r=>({...r,availability_status:stockStatus(r,threshold),expiry_status:expiryStatus(r)} as DataRow)).filter(r=>(!product||r.product_name===product)&&(!funding||String(r.funding_source??'').toLowerCase()===funding)&&(!status||r.availability_status===status||(status==='Expiring stock'&&(stockNumber(r.expiring_units)??0)>0)||(status==='Expired stock'&&(stockNumber(r.expired_units)??0)>0)||(status==='Review expiry'&&r.expiry_status==='Review expiry')));
  const bySite=new Map<string,DataRow[]>();for(const r of filtered){const id=String(r.site_id);const a=bySite.get(id)||[];a.push(r);bySite.set(id,a);}
  const recorded=new Set(scoped.map(r=>String(r.site_id)));
  const count=(a:DataRow[],s:string)=>a.filter(r=>r.availability_status===s).length;
  const compare:DataRow[]=eligible.filter(s=>selection.has(s.id)).map(s=>{const a=bySite.get(s.id)||[];return {site_id:s.id,site_name:s.site_name,province:provinceOf(s),record_status:!recorded.has(s.id)?'No stock records':a.length?'Matching records':'No matching records',lines:a.length,available_lines:count(a,'Available'),low_lines:count(a,'Low stock'),out_lines:count(a,'Out of stock'),unavailable_lines:count(a,'Stock unavailable'),review_lines:count(a,'Review balance'),expiring_lines:a.filter(r=>(stockNumber(r.expiring_units)??0)>0).length,expired_lines:a.filter(r=>(stockNumber(r.expired_units)??0)>0).length};});
  const visibleClinics=eligible.filter(s=>`${s.site_name} ${provinceOf(s)} ${s.city||''}`.toLowerCase().includes(clinicQuery.toLowerCase()));
  const unmatched=rows.filter(r=>!sites.some(s=>s.id===String(r.site_id))).length;
  const reset=()=>{setProvince('');setMode('all');setChosen([]);setClinicQuery('');setProduct('');setFunding('');setStatus('');setThreshold(5);setView('detail');};
  const output=view==='detail'?filtered:compare;
  const cols=view==='detail'?stockColumns:comparisonColumns;
  return <section className="epi-stock-print" style={ui.panel}>
    <style>{`@media print { body * {visibility:hidden;} .epi-stock-print,.epi-stock-print * {visibility:visible;} .epi-stock-print {position:absolute;left:0;top:0;width:100%;box-sizing:border-box;} .epi-stock-print .stock-controls {display:none!important;} .epi-stock-print table {font-size:10px!important;} .epi-stock-print td,.epi-stock-print th {padding:4px!important;} }`}</style>
    <h3>National stock monitoring</h3><p style={ui.muted}>Current stock snapshot by clinic, product and funding source. This is not a historical monthly reconciliation.</p>
    <div className="stock-controls"><div style={ui.row}><button type="button" style={ui.secondary} disabled={busy} onClick={refresh}>Refresh stock overview</button><button type="button" style={ui.secondary} disabled={busy} onClick={reset}>Reset filters</button></div>
    <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
      <div style={{...ui.grid,marginBottom:12}}><label><span style={ui.label}>Province</span><select style={ui.field} value={province} onChange={e=>{setProvince(e.target.value);setChosen([]);setClinicQuery('');setProduct('');}}><option value="">All provinces</option>{provinceOptions.map(p=><option key={p}>{p}</option>)}</select></label>
      <label><span style={ui.label}>Clinic selection</span><select style={ui.field} value={mode} onChange={e=>{const m=e.target.value as typeof mode;setMode(m);setChosen(m==='single'&&effective.length===1?effective:m==='multiple'&&mode==='single'?effective:[]);setProduct('');}}><option value="all">All clinics in selected province(s)</option><option value="single">Single clinic</option><option value="multiple">Multiple clinics</option></select></label>
      {mode==='single'&&<label><span style={ui.label}>Select clinic</span><select style={ui.field} value={effective[0]||''} onChange={e=>{setChosen(e.target.value?[e.target.value]:[]);setProduct('');}}><option value="">Choose clinic</option>{eligible.map(s=><option key={s.id} value={s.id}>{s.site_name} — {provinceOf(s)}{s.is_active?'':' (inactive)'}</option>)}</select></label>}</div>
      {mode==='multiple'&&<div style={{...ui.panel,background:'#f8fafc'}}><label><span style={ui.label}>Search clinics</span><input style={ui.field} value={clinicQuery} onChange={e=>setClinicQuery(e.target.value)} placeholder="Search clinic, city or province"/></label><div style={{...ui.row,margin:'12px 0'}}><button type="button" style={ui.secondary} onClick={()=>{setChosen(eligible.map(s=>s.id));setProduct('');}}>Select all in scope</button><button type="button" style={ui.secondary} onClick={()=>{setChosen(old=>Array.from(new Set([...old,...visibleClinics.map(s=>s.id)])));setProduct('');}}>Select search results</button><button type="button" style={ui.secondary} onClick={()=>{setChosen([]);setProduct('');}}>Clear selection</button></div><div style={{maxHeight:220,overflowY:'auto'}}>{visibleClinics.map(s=><label key={s.id} style={{display:'block',padding:8,borderBottom:'1px solid #e2e8f0'}}><input type="checkbox" checked={selection.has(s.id)} onChange={e=>{const checked=e.target.checked;setChosen(old=>checked?Array.from(new Set([...old,s.id])):old.filter(id=>id!==s.id));setProduct('');}}/> {s.site_name} — {provinceOf(s)}{s.is_active?'':' (inactive)'}</label>)}{!visibleClinics.length&&<p>No matching clinics.</p>}</div></div>}
      <div style={ui.grid}><label><span style={ui.label}>Vaccine / product</span><select style={ui.field} value={product} onChange={e=>setProduct(e.target.value)}><option value="">All products with stock records</option>{products.map(p=><option key={p}>{p}</option>)}{product&&!products.includes(product)&&<option value={product}>{product} (no records)</option>}</select></label>
      <label><span style={ui.label}>Funding source</span><select style={ui.field} value={funding} onChange={e=>setFunding(e.target.value)}><option value="">All funding sources</option><option value="public">Public</option><option value="private">Private</option></select></label>
      <label><span style={ui.label}>Stock status</span><select style={ui.field} value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{['Available','Low stock','Out of stock','Stock unavailable','Expiring stock','Expired stock','Review balance','Review expiry'].map(s=><option key={s}>{s}</option>)}</select></label>
      <label><span style={ui.label}>Low-stock threshold (stock units)</span><input type="number" min={0} max={1000000} step={1} style={ui.field} value={threshold} onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=0&&n<=1000000)setThreshold(n);}}/></label>
      <label><span style={ui.label}>Display</span><select style={ui.field} value={view} onChange={e=>setView(e.target.value as typeof view)}><option value="detail">Detailed stock balances</option><option value="compare">Clinic comparison</option></select></label></div>
    </fieldset></div>
    <p style={ui.muted}><strong>{effective.length} clinics selected</strong> | {province||'All provinces'} | {product||'All products'} | {funding||'All funding'} | {status||'All statuses'} | Low stock: {threshold===0?'disabled':`1–${threshold} units`}</p>
    {busy&&<p role="status">Loading current stock…</p>}
    {!busy&&!ready&&<p role="alert">Stock data has not loaded successfully. Refresh before using this report.</p>}
    {ready&&!busy&&<><p style={ui.muted}>Snapshot fetched: {loadedAt}</p>{!effective.length?<p role="status">Select at least one clinic. No records or export are shown for an empty selection.</p>:<>
    <div style={ui.grid}>{[['Selected clinics',effective.length],['Clinics with stock records',recorded.size],['Clinics without stock records',effective.length-recorded.size],['Matching stock lines',filtered.length],['Low-stock lines',count(filtered,'Low stock')],['Out-of-stock lines',count(filtered,'Out of stock')],['Unavailable lines',count(filtered,'Stock unavailable')],['Expiring lines',filtered.filter(r=>(stockNumber(r.expiring_units)??0)>0).length],['Expired lines',filtered.filter(r=>(stockNumber(r.expired_units)??0)>0).length]].map(([label,n])=><div key={label} style={{...ui.panel,margin:0}}><p style={ui.muted}>{label}</p><h2 style={{margin:'6px 0'}}>{n}</h2></div>)}</div>
    {view==='detail'&&compare.some(r=>r.record_status==='No stock records')&&<p style={ui.muted}>No stock records: {compare.filter(r=>r.record_status==='No stock records').map(r=>r.site_name).join(', ')}. This is not evidence of zero stock.</p>}
    <Table columns={cols} rows={output}/><p style={ui.muted}>Counts refer to stock lines, not doses or patients. Stock units are never summed across unlike products. Low stock is a configurable screening threshold, not a reorder recommendation. Expiry flags come from the existing summary. Nominal doses exclude usable-dose estimates for opened vials.</p>
    <div className="stock-controls" style={ui.row}><button type="button" style={ui.btn} disabled={!output.length} onClick={()=>stockCsv(output,cols,`epi-stock-${view}-${dateToday()}-${effective.length}-clinics.csv`)}>Export selected {view==='detail'?'stock':'comparison'} CSV</button><button type="button" style={ui.secondary} onClick={()=>window.print()}>Print / Save PDF</button></div></>}
    {unmatched>0&&<p role="alert">{unmatched} stock lines could not be matched to the clinic directory and are excluded. Refresh and check clinic identifiers.</p>}
    {diagnostics&&<details className="stock-controls" style={{marginTop:20}}><summary>National database diagnostics (unfiltered)</summary><p style={ui.muted}>Stock batches: {diagnostics.batches} | Movements: {diagnostics.movements} | Summary rows: {diagnostics.summary_rows} | Active products: {diagnostics.active_products}</p>{diagnostics.summary_rows!==rows.length&&<p role="alert">Summary row count differs from the loaded snapshot. Refresh and investigate if the difference persists.</p>}</details>}</>}
  </section>;
}

function scheduleReviewCount(r:DataRow){return nval(r.overdue_milestones)+nval(r.due_today)+nval(r.age_review)+nval(r.mapping_review);}
const scheduleStatusInfo:Record<string,{group:string;label:string;color:string}>={
 "Overdue - unverified":{group:"review",label:"Past due — check vaccination history",color:"#b91c1c"},
 "Due today - unverified":{group:"review",label:"Due today — check history",color:"#b45309"},
 "Age / catch-up review":{group:"review",label:"Late — catch-up assessment",color:"#b45309"},
 "History / mapping review":{group:"review",label:"Check vaccination history / product",color:"#b45309"},
 "Upcoming":{group:"upcoming",label:"Due within 30 days",color:"#0369a1"},
 "Future":{group:"future",label:"Not yet due",color:"#64748b"},
 "Recorded - verify validity":{group:"recorded",label:"Vaccination recorded — verify validity",color:"#047857"}
};
function scheduleInfo(status:unknown){return scheduleStatusInfo[String(status)]||{group:"other",label:"Unclassified — investigate",color:"#b91c1c"};}
function AdminScheduleTracker({sites}:{sites:Clinic[]}){
 const [province,setProvince]=useState("");const [mode,setMode]=useState("all");const [ids,setIds]=useState<string[]>([]);const [search,setSearch]=useState("");const [result,setResult]=useState<{as_of:string;guide_version:string;clinics:DataRow[];milestones:DataRow[]}|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [view,setView]=useState("review");const [detailSite,setDetailSite]=useState("");const [detailSearch,setDetailSearch]=useState("");
 const available=sites.filter(s=>!province||(s.province||"Not recorded")===province);const visible=available.filter(s=>`${s.site_name} ${s.city||""}`.toLowerCase().includes(search.toLowerCase()));const scope=mode==="all"?available.map(s=>s.id):ids.filter(id=>available.some(s=>s.id===id));
 const clinics:DataRow[]=(result?.clinics||[]).map<DataRow>(r=>({...r,review_milestones:scheduleReviewCount(r),followup_rate:nval(r.assessed_children)?`${(100*nval(r.patients_needing_review)/nval(r.assessed_children)).toFixed(1)}%`:"Not assessed"})).sort((a,b)=>nval(b.patients_needing_review)-nval(a.patients_needing_review));
 const cols:[string,string][]=[["site_name","Clinic"],["province","Province"],["assessed_children","Children assessed"],["patients_needing_review","Children needing follow-up"],["review_milestones","Milestones to review"],["upcoming_30_days","Due within 30 days"],["recorded_milestones","Recorded milestones"],["followup_rate","Children needing follow-up (%)"]];
 const detailCols:[string,string][]=[["site_name","Clinic"],["label","Vaccine / dose"],["action_label","Action / status"],["milestones","Milestones"]];
 const allDetails:DataRow[]=(result?.milestones||[]).map<DataRow>(r=>({...r,action_label:scheduleInfo(r.status).label,action_group:scheduleInfo(r.status).group}));
 const detailScope=allDetails.filter(r=>!detailSite||String(r.site_id)===detailSite);
 const rows=detailScope.filter(r=>view==="all"||r.action_group===view).filter(r=>`${r.label} ${r.site_name} ${r.action_label}`.toLowerCase().includes(detailSearch.trim().toLowerCase()));
 const total=(k:string)=>clinics.reduce((n,r)=>n+nval(r[k]),0);
 async function load(){if(busy||!scope.length)return;setBusy(true);setResult(null);setError("");setView("review");setDetailSite("");setDetailSearch("");try{const {data,error:e}=await supabase.rpc("epi_schedule_tracking",{p_mode:"admin",p_site_ids:scope,p_patient_id:null});if(e)throw new Error(e.message);if(!data||!Array.isArray(data.clinics)||!Array.isArray(data.milestones))throw new Error("Invalid reporting response");setResult(data);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}}
 return <section style={ui.panel}><h3>Immunisation follow-up</h3><p style={ui.muted}>Find children requiring a vaccination history or catch-up review. Missing digital records are not proof of missed vaccinations. Recorded doses still require clinical validity checks.</p>
 <fieldset disabled={busy} style={{border:0,padding:0,margin:0}}><div style={ui.grid}><label>Province<select style={ui.field} value={province} onChange={e=>{setProvince(e.target.value);setIds([]);setResult(null);}}><option value="">All provinces</option>{Array.from(new Set(sites.map(s=>s.province||"Not recorded"))).sort().map(p=><option key={p}>{p}</option>)}</select></label><label>Clinic selection<select style={ui.field} value={mode} onChange={e=>{setMode(e.target.value);setIds([]);setResult(null);}}><option value="all">All clinics</option><option value="single">Single clinic</option><option value="multiple">Multiple clinics</option></select></label></div>
 {mode==="single"&&<select aria-label="Clinic" style={ui.field} value={ids[0]||""} onChange={e=>{setIds(e.target.value?[e.target.value]:[]);setResult(null);}}><option value="">Select clinic</option>{available.map(s=><option key={s.id} value={s.id}>{s.site_name}</option>)}</select>}
 {mode==="multiple"&&<><input style={ui.field} placeholder="Search clinics" value={search} onChange={e=>setSearch(e.target.value)}/><div style={ui.row}><button type="button" style={ui.secondary} onClick={()=>{setIds(available.map(s=>s.id));setResult(null);}}>Select all</button><button type="button" style={ui.secondary} onClick={()=>{setIds([]);setResult(null);}}>Clear</button></div><div style={{maxHeight:220,overflowY:"auto",padding:10}}>{visible.map(s=><label key={s.id} style={{display:"block",padding:6}}><input type="checkbox" checked={ids.includes(s.id)} onChange={e=>{setIds(old=>e.target.checked?[...old,s.id]:old.filter(x=>x!==s.id));setResult(null);}}/> {s.site_name} — {s.province||"Not recorded"}</label>)}</div></>}
 <p>{scope.length} clinics selected</p><button type="button" style={ui.btn} disabled={!scope.length||busy} onClick={()=>void load()}>{busy?"Loading…":"Run follow-up report"}</button></fieldset>
 {error&&<p role="alert" style={{color:"#b91c1c"}}>{error}</p>}
 {result&&<><h4>Facility summary · {result.as_of}</h4><p style={ui.muted}>Registered childhood cohort (under 18). Children are counted once per clinic; milestones are individual vaccine/dose checks, not children. This is not verified population coverage.</p>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,180px),1fr))",gap:12,margin:"16px 0"}}>{[["Children assessed",total("assessed_children"),"#183646"],["Children needing follow-up",total("patients_needing_review"),"#b91c1c"],["Milestones requiring review",total("review_milestones"),"#b45309"],["Recorded milestones",total("recorded_milestones"),"#047857"],["Due within 30 days",total("upcoming_30_days"),"#0369a1"]].map(([label,n,color])=><div key={label} style={{...ui.panel,margin:0}}><div style={ui.muted}>{label}</div><h2 style={{margin:"8px 0 0",color:String(color)}}>{n}</h2></div>)}</div>
 <div style={{...ui.panel,background:"#fffbeb"}}><strong>Why milestones require review</strong><div style={{...ui.row,marginTop:10,gap:20}}><span>Past due: <b>{total("overdue_milestones")}</b></span><span>Due today: <b>{total("due_today")}</b></span><span>Late / catch-up: <b>{total("age_review")}</b></span><span>History / product check: <b>{total("mapping_review")}</b></span></div><p style={{...ui.muted,marginBottom:0}}>These four categories are mutually exclusive in the current tracker. A child can have several milestones to review.</p></div>
 <h4>Compare clinics</h4><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,280px),1fr))",gap:12}}>{clinics.map(r=><div key={String(r.site_id)} style={{...ui.panel,margin:0}}><strong>{r.site_name}</strong><p style={ui.muted}>{r.province}</p><p><strong>{nval(r.patients_needing_review)} / {nval(r.assessed_children)}</strong> children needing follow-up</p><p>{r.review_milestones} milestones to review · {nval(r.upcoming_30_days)} upcoming · {nval(r.recorded_milestones)} recorded</p>{!nval(r.assessed_children)&&<p style={ui.muted}>No children assessed; adherence cannot be determined.</p>}<button type="button" style={ui.secondary} onClick={()=>{setDetailSite(String(r.site_id));setView("review");setDetailSearch("");}}>View clinic follow-up</button></div>)}</div>{!clinics.length&&<p>No facilities returned for this selection.</p>}
 <div style={{...ui.row,marginTop:14}}><button type="button" style={ui.secondary} disabled={!clinics.length} onClick={()=>adminReportCsv(`epi-schedule-facilities-${result.as_of}.csv`,clinics,cols,{as_of:result.as_of,guide_version:result.guide_version})}>Export facility CSV</button></div>
 <h4>Vaccine milestone details</h4><div style={ui.grid}><label>Clinic<select style={ui.field} value={detailSite} onChange={e=>setDetailSite(e.target.value)}><option value="">All selected clinics</option>{clinics.map(r=><option key={String(r.site_id)} value={String(r.site_id)}>{r.site_name}</option>)}</select></label><label>Find vaccine<input style={ui.field} value={detailSearch} onChange={e=>setDetailSearch(e.target.value)} placeholder="e.g. BCG or Hexavalent"/></label></div>
 <div style={ui.row}>{[["review","Needs review"],["upcoming","Upcoming"],["recorded","Recorded"],["future","Not yet due"],["all","All milestones"]].map(([key,label])=><button key={key} type="button" aria-pressed={view===key} style={view===key?ui.btn:ui.secondary} onClick={()=>setView(key)}>{label} ({detailScope.filter(r=>key==="all"||r.action_group===key).reduce((n,r)=>n+nval(r.milestones),0)})</button>)}</div>
 {rows.length?<div style={{overflowX:"auto",marginTop:12}}><table style={ui.table}><thead><tr>{detailCols.map(([key,label])=><th key={key} style={ui.cell}>{label}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{detailCols.map(([key])=><td key={key} style={{...ui.cell,...(key==="action_label"?{color:scheduleInfo(r.status).color,fontWeight:600}:{})}}>{display(r[key])}</td>)}</tr>)}</tbody></table></div>:<p style={ui.muted}>No matching milestones in this view.</p>}
 <button type="button" style={ui.secondary} disabled={!rows.length} onClick={()=>adminReportCsv(`epi-schedule-${view}-${result.as_of}.csv`,rows,detailCols,{as_of:result.as_of,guide_version:result.guide_version})}>Export displayed milestones CSV</button>
 <details style={{marginTop:20}}><summary>Data quality and technical details</summary><p>Invalid or missing dates of birth: {total("invalid_dob")} · Adults outside childhood tracker: {total("adults_not_assessed")}</p><Table columns={[["site_name","Clinic"],["registered_patients","Registered"],["invalid_dob","Invalid / missing DOB"],["adults_not_assessed","Adults not assessed"],["overdue_milestones","Past due"],["due_today","Due today"],["age_review","Catch-up review"],["mapping_review","History / mapping review"]]} rows={clinics}/><p style={ui.muted}>{result.guide_version}. The tracker includes matched administrations at the selected clinic and documented historical milestone evidence entered by its healthcare workers. Unmapped MR and Tdap administrations still need review; verify records from elsewhere. It does not assess Vitamin A, mebendazole, maternal Tdap, HPV or private schedules.</p></details></>}
 <details style={{marginTop:20}}><summary>Routine schedule reference</summary><p>Birth: BCG, OPV 0 · 6 weeks: OPV 1, RV 1, Hexavalent 1, PCV 1 · 10 weeks: Hexavalent 2 · 14 weeks: RV 2, Hexavalent 3, PCV 2 · 6 months: MR 1 · 9 months: PCV 3 · 12 months: MR 2 · 18 months: Hexavalent 4 · 6 and 12 years: Tdap.</p><p style={ui.muted}>Advisory only. Verify against current <a href="https://www.health.gov.za/wp-content/uploads/2026/10/Primary-Healthcare-Chapter-13-Immunisation-with-supporting-NEMLC-Report-13-October-2026.pdf" target="_blank" rel="noreferrer">NDoH guidance</a> and the Road to Health Booklet. Late presentation requires individual clinical assessment, not automatic catch-up scheduling.</p></details>
 </section>;
}
