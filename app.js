import { initializeApp } from "./vendor/firebase-bundle.js?v=3";
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut, updateProfile, EmailAuthProvider, reauthenticateWithCredential } from "./vendor/firebase-bundle.js?v=3";
import { getFirestore, collection, doc, setDoc, getDoc, getDocs, deleteDoc, onSnapshot, runTransaction, serverTimestamp, increment, query, where } from "./vendor/firebase-bundle.js?v=3";
import { getStorage, ref, uploadString, getDownloadURL } from "./vendor/firebase-bundle.js?v=3";
import { getFunctions, httpsCallable } from "./vendor/firebase-bundle.js?v=3";
import { openDB } from "./vendor/firebase-bundle.js?v=3";
import { createStock } from "./stock.js?v=1";
import { createSets } from "./sets.js?v=8";

const firebaseConfig={apiKey:"AIzaSyDu3T1shPJoooMNwhpPijfJsPaNc2JWWhM",authDomain:"friends-hospital-pharmacy.firebaseapp.com",projectId:"friends-hospital-pharmacy",storageBucket:"friends-hospital-pharmacy.firebasestorage.app",messagingSenderId:"277311494482",appId:"1:277311494482:web:84f77fd637d765c08f028b",measurementId:"G-RWBC6T7X1T"};
const app=initializeApp(firebaseConfig),auth=initializeAuth(app,{persistence:[indexedDBLocalPersistence,browserLocalPersistence,browserSessionPersistence]}),db=getFirestore(app),storage=getStorage(app),functions=getFunctions(app,"us-central1");try{storage.maxUploadRetryTime=8000;storage.maxOperationRetryTime=8000;}catch(e){}
const SUPPORT_WHATSAPP="923486314013";
let localDB=null,accountEpoch="",authTransition=0,syncBlocked=false,syncOwnerUid=null;
async function openUserDB(uid){if(localDB){localDB.close();localDB=null;}const opened=await openDB("friends-pharmacy-"+uid,4,{upgrade(d){if(!d.objectStoreNames.contains("stock"))d.createObjectStore("stock",{keyPath:"id"});if(!d.objectStoreNames.contains("medicines"))d.createObjectStore("medicines",{keyPath:"id"});if(!d.objectStoreNames.contains("pending"))d.createObjectStore("pending",{keyPath:"id"});if(!d.objectStoreNames.contains("meta"))d.createObjectStore("meta");if(!d.objectStoreNames.contains("bills"))d.createObjectStore("bills",{keyPath:"id"});}});if(currentUser?.uid!==uid){opened.close();return;}localDB=opened;}
async function clearAccountLocalData(dbRef,epoch){for(const name of ["medicines","bills","pending","meta"])await dbRef.clear(name);if(epoch)await dbRef.put("meta",epoch,"dataEpoch");}
async function ensureAccountEpoch(uid,dbRef){
 let state=await getDoc(doc(db,"users",uid)),createdNow=false;
 if(!state.exists()){const fresh=crypto.randomUUID();await setDoc(doc(db,"users",uid),{dataEpoch:fresh,dataEpochUpdatedAt:serverTimestamp()});state=await getDoc(doc(db,"users",uid));createdNow=true;}
 const epoch=state.data()?.dataEpoch;if(typeof epoch!=="string"||!epoch)throw new Error("Account data version is missing. Cloud sync paused for safety.");
 const localEpoch=await dbRef.get("meta","dataEpoch");
 // A legacy local database may not have an epoch marker. Adopt the cloud
 // marker without deleting its existing medicines, bills, or pending queue.
 if(!localEpoch){await dbRef.put("meta",epoch,"dataEpoch");}
 else if(localEpoch!==epoch){
  syncBlocked=true;
  syncNotice="Local and cloud account versions differ. Local data is preserved; syncing is paused for safe recovery.";
  status();
  throw new Error(syncNotice);
 }
 accountEpoch=epoch;return epoch;
}
function resetAccountMemory(){medicines=[];bill=[];pendingBills=[];savedBills=[];refundReturns=[];refundPurchases=[];refundDraftLoaded=false;roundingApplied=0;roundingBase=null;editingBillId=null;editingBillCreatedAt=0;medicineModeEnabled=false;syncNotice="";syncBlocked=false;if($("medicineEditMode"))$("medicineEditMode").checked=false;for(const id of ["patientName","tokenNumber","refundPatientName","refundTokenNumber","discount"])if($(id))$(id).value=id==="discount"?"0":"";setDiscountEditor(false);setPackage(false);renderBill();renderPendingBills();renderRefundWorkspace();renderMedicines();renderBillingHistory();}
let medicines=[],bill=[],unsubscribe=null,historyUnsubscribe=null,currentUser=null,roundingApplied=0,roundingBase=null,savedBills=[],editingBillId=null,editingBillCreatedAt=0,syncPromise=null,syncRetryTimer=null,syncRetryDelay=5000,syncNotice="",medicineModeEnabled=true,medicineImageDraft="",medicineImageRotation=0,medicineImageCrop=false,medicineVisibleCount=9,historyVisibleCount=9,historyObserver=null;
// Free (Spark) plan: Firebase Storage needs a paid plan, so photos are saved compressed inside Firestore. Set to true only after enabling Storage.
const USE_FIREBASE_STORAGE=false;
let historyOwnerUid=null,ignoreSyncBackoff=false,pendingPanelBusy=false,pendingPanelDirty=false;let storageSkipUntil=0,storageFailedAt=0,lastStorageWarnAt=0,syncBatchTotal=0,syncLastDone=0,syncLastDoneTimer=null,syncWasPending=false,pendingPanelTimer=null,pendingPanelLast=0,pendingPanelWaiters=[],syncDurations=[],syncRun={active:false,list:[],doneIds:new Set(),id:"",label:"",stage:"",jobStart:0};const SYNC_JOB_TIMEOUT=180000,SYNC_IMAGE_TIMEOUT=25000;
const asArray=value=>Array.isArray(value)?value:[];
const $=id=>document.getElementById(id),money=n=>"Rs. "+Number(n||0).toFixed(2),wholeMoney=n=>"Rs. "+Math.round(Number(n)||0).toLocaleString("en-PK"),medicinePriceText=n=>{const v=Number(n)||0;return "Rs. "+(Number.isInteger(v)?v.toLocaleString("en-PK"):String(v));};
const show=(id,yes)=>$(id).classList.toggle("hidden",!yes);
function isPackageBill(){return !!($("pkgOn")&&$("pkgOn").checked);}
function setPackage(on,name){if(!$("pkgOn"))return;on=!!on;$("pkgOn").checked=on;$("pkgName").value=on?(name||""):"";$("pkgNameWrap").classList.toggle("hidden",!on);$("pkgToggleRow").classList.toggle("on",on);$("pkgToggleRow").classList.toggle("hidden",!on);const dt=document.querySelector(".discount-tools");if(dt)dt.classList.toggle("hidden",on);}
function setDiscountEditor(open){const toggle=$("discountToggle"),field=$("discountField");if(!toggle||!field)return;toggle.classList.toggle("hidden",open);field.classList.toggle("hidden",!open);toggle.setAttribute("aria-expanded",String(open));}
// Keep the discount editor open while a discount is entered; outside clicks must not erase it.

let toastTimer=null,toastRemaining=0,toastStarted=0;
function notify(message,type="success",duration=3600){
 let host=$("toastHost");if(!host){host=document.createElement("div");host.id="toastHost";host.className="toast-host";host.setAttribute("aria-live","polite");host.setAttribute("aria-atomic","true");document.body.append(host);}
 if(toastTimer)clearTimeout(toastTimer);
 const node=document.createElement("div");node.className="app-toast toast-"+type;
 const icon=document.createElement("span");icon.className="toast-icon";icon.textContent=type==="success"?"✓":type==="error"?"!":type==="warning"?"⚠":"✎";
 const textNode=document.createElement("span");textNode.className="toast-copy";textNode.textContent=message;
 const close=document.createElement("button");close.type="button";close.className="toast-close";close.setAttribute("aria-label","Dismiss notification");close.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>';
 const track=document.createElement("span");track.className="toast-progress";const bar=document.createElement("i");track.append(bar);node.append(icon,textNode,close,track);host.replaceChildren(node);
 toastRemaining=duration;let started=0;
 const dismiss=()=>{if(!node.isConnected)return;clearTimeout(toastTimer);toastTimer=null;node.classList.add("toast-leaving");setTimeout(()=>node.remove(),220);};
 const pause=()=>{if(!toastTimer)return;clearTimeout(toastTimer);toastTimer=null;toastRemaining=Math.max(0,toastRemaining-(performance.now()-started));bar.style.animationPlayState="paused";};
 const resume=()=>{if(!node.isConnected||toastTimer||toastRemaining<=0)return;started=performance.now();bar.style.animationDuration=toastRemaining+"ms";bar.style.animationPlayState="running";bar.style.animationName="toast-drain";bar.style.animationTimingFunction="linear";toastTimer=setTimeout(dismiss,toastRemaining);};
 bar.addEventListener("animationend",dismiss);node.addEventListener("mouseenter",pause);node.addEventListener("mouseleave",resume);node.addEventListener("focusin",pause);node.addEventListener("focusout",resume);close.onclick=dismiss;resume();
}

let modalNode=null,modalPlaceholder=null,modalKind="",billSearchActiveIndex=-1,refundSearchActiveIndex={return:-1,new:-1};
function openAppModal(node,title,subtitle="",kind="content"){
 if(!node)return;
 if(modalNode)closeAppModal();
 modalNode=node;modalKind=kind;modalPlaceholder=document.createComment("modal-origin");
 if(node.parentNode)node.parentNode.insertBefore(modalPlaceholder,node);else modalPlaceholder=null;
 $("appModalTitle").textContent=title;$("appModalSubtitle").textContent=subtitle;
 $("appModalDialog")?.classList.toggle("confirm-mode",kind==="confirm");$("appModalDialog")?.classList.toggle("bill-edit-mode",kind==="edit");$("appModalDialog")?.classList.toggle("stock-mode",kind==="stock");
 $("appModalBody").replaceChildren(node);$("appModal").classList.remove("hidden");
 document.body.classList.add("modal-open");
}
function closeAppModal(){
 if(modalNode&&modalPlaceholder?.parentNode){modalPlaceholder.parentNode.insertBefore(modalNode,modalPlaceholder);modalPlaceholder.remove();}
 if(modalNode&&modalKind==="view")modalNode.classList.add("hidden");
 $("appModal").classList.add("hidden");$("appModalDialog")?.classList.remove("confirm-mode","bill-edit-mode","stock-mode");$("appModalBody").replaceChildren();
 document.body.classList.remove("modal-open");modalNode=null;modalPlaceholder=null;modalKind="";
}
function busyStart(btn,label){
 if(!btn)return()=>{};const prev=btn.textContent;btn.classList.add("is-busy");btn.setAttribute("aria-busy","true");btn.disabled=true;btn.textContent=label;
 return()=>{btn.classList.remove("is-busy");btn.removeAttribute("aria-busy");btn.disabled=false;if(btn.textContent===label)btn.textContent=prev;};
}
function confirmAction(title,message,confirmLabel="Delete",task=null,busyLabel="Working…"){
 return new Promise(resolve=>{
  const box=document.createElement("div");box.className="confirm-dialog-content";
  const copy=document.createElement("p");copy.textContent=message;
  const problem=document.createElement("p");problem.className="message error";problem.setAttribute("role","alert");
  const actions=document.createElement("div");actions.className="modal-actions";
  const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
  const yes=document.createElement("button");yes.type="button";yes.className="danger-button";yes.textContent=confirmLabel;
  actions.append(cancel,yes);box.append(copy,problem,actions);
  let working=false;
  const finish=value=>{closeAppModal();resolve(value);};
  cancel.onclick=()=>{if(!working)finish(false);};
  yes.onclick=async()=>{
   if(working)return;if(!task){finish(true);return;}
   working=true;yes.disabled=cancel.disabled=true;yes.classList.add("is-busy");yes.textContent=busyLabel;problem.textContent="";
   try{await task();finish(true);}
   catch(err){working=false;yes.disabled=cancel.disabled=false;yes.classList.remove("is-busy");yes.textContent=confirmLabel;problem.textContent="Could not complete: "+(err?.message||"unknown error");}
  };
  openAppModal(box,title,"Please confirm this action.","confirm");
 });
}
$("appModalClose").onclick=()=>{if(modalKind==="edit")cancelBillEdit();else if(modalKind==="medicine")closeMedicineModal();else closeAppModal();};
$("appModal").addEventListener("click",e=>{if(e.target===$("appModal")){if(modalKind==="edit")cancelBillEdit();else if(modalKind==="medicine")closeMedicineModal();else closeAppModal();}});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("appModal").classList.contains("hidden")){if(modalKind==="edit")cancelBillEdit();else if(modalKind==="medicine")closeMedicineModal();else closeAppModal();}});
const RECOVERY_ADMIN_UID="Ud1gC1ZCaqZWSOhGPU63Wl26IzY2";
let recoveryAdminUnsubscribe=null;
function setupRecoveryAdmin(user){
 const header=document.querySelector(".main header"),settings=$("settingsPage")?.querySelector(".settings-panel");
 let bell=$("recoveryAdminBell"),link=$("recoveryAdminLink");
 if(user?.uid===RECOVERY_ADMIN_UID){
  if(!bell&&$("userLabel")){bell=document.createElement("button");bell.id="recoveryAdminBell";bell.type="button";bell.className="secondary";bell.style.cssText="margin-right:10px;min-height:38px;padding:7px 12px;display:none";bell.innerHTML="♢ <span id='recoveryAdminCount'>0</span>";bell.title="Pending recovery requests";$("userLabel").parentNode.insertBefore(bell,$("userLabel"));bell.onclick=()=>window.open("./recovery-admin.html","_blank","noopener");}
  if(!link&&settings){link=document.createElement("a");link.id="recoveryAdminLink";link.href="./recovery-admin.html";link.textContent="♢ Recovery Admin";link.style.cssText="display:inline-flex;margin:12px 0;padding:10px 14px;border-radius:10px;background:#e8f3ec;color:#176b55;font-weight:700;text-decoration:none";settings.insertBefore(link,settings.firstChild);}
  if(recoveryAdminUnsubscribe)recoveryAdminUnsubscribe();
  recoveryAdminUnsubscribe=onSnapshot(collection(db,"editModeRecoveryRequests"),snap=>{const count=$("recoveryAdminCount");if(count)count.textContent=String(snap.size);if(bell){bell.title=snap.size+" pending recovery request"+(snap.size===1?"":"s");bell.style.background="#fff1d6";bell.style.display=snap.size?"inline-flex":"none";}},err=>console.warn("Recovery notifications unavailable:",err));
 }else{if(bell)bell.remove();if(link)link.remove();if(recoveryAdminUnsubscribe){recoveryAdminUnsubscribe();recoveryAdminUnsubscribe=null;}}
}
function status(){ $("connection").textContent=syncBlocked?"● Cloud sync paused":navigator.onLine?"● Online / Firebase sync":"● Offline / Local mode";updatePendingPanel(); }
function fmtEta(ms){const secs=Math.max(1,Math.round(ms/1000));return secs<60?"about "+secs+" sec left":"about "+Math.ceil(secs/60)+" min left";}
function renderSyncProgress(listNode,left,done,total,errors){
 let box=$("pendingSyncProgress");
 if(!box){box=document.createElement("div");box.id="pendingSyncProgress";box.className="sync-progress hidden";box.setAttribute("role","status");box.setAttribute("aria-live","polite");box.innerHTML='<div class="sync-progress-top"><b class="sync-progress-title"></b><span class="sync-progress-pct"></span></div><div class="sync-bar"><span class="sync-bar-fill"></span></div><div class="sync-progress-stats"><span class="ok"></span><span class="wait"></span><span class="eta"></span></div><div class="sync-now"></div>';listNode.before(box);}
 const q=sel=>box.querySelector(sel),active=syncRun.active&&left>0;
 if(left===0&&!syncLastDone){box.classList.add("hidden");return;}
 box.classList.remove("hidden");box.classList.toggle("is-active",active);box.classList.toggle("is-done",left===0);
 const pct=left===0?100:Math.min(99,Math.round(done/Math.max(1,total)*100));
 q(".sync-progress-title").textContent=left===0?"All synced ✔":active?"Syncing to Firebase…":"Waiting to sync";
 q(".sync-progress-pct").textContent=pct+"%";q(".sync-bar-fill").style.width=pct+"%";
 q(".ok").textContent=left===0?"✔ "+syncLastDone+" record"+(syncLastDone===1?"":"s")+" synced":"✔ "+done+" synced";
 q(".wait").textContent=left===0?"":"⏳ "+left+" remaining"+(errors?" · ⚠ "+errors+" with errors":"");
 q(".eta").textContent=active&&syncDurations.length>=3?fmtEta(syncDurations.reduce((a,b)=>a+b,0)/syncDurations.length*left):"";
 const now=q(".sync-now");now.replaceChildren();
 if(active&&syncRun.label){const dot=document.createElement("i");const text=document.createElement("span");text.textContent="Now: "+syncRun.label+" — "+(syncRun.stage||"saving…");now.append(dot,text);}
}
async function renderPendingPanel(){
 const countNode=$("pendingSyncCount"),listNode=$("pendingSyncList"),retry=$("retryPendingSync");if(!countNode||!listNode||!localDB)return;
 if(pendingPanelBusy){pendingPanelDirty=true;return;}
 pendingPanelBusy=true;
 try{do{pendingPanelDirty=false;
  // While a sync run is active use its in-memory list (reading the queue again would re-load every image).
  const jobs=syncRun.active&&syncRun.list.length?syncRun.list.filter(j=>!syncRun.doneIds.has(j.id)):(await listPendingMeta(localDB)).sort((a,b)=>a.queuedAt-b.queuedAt);
  const left=jobs.length;
  {const panel=$("pendingSyncPanel");if(panel)panel.hidden=left===0&&!syncLastDone&&!syncRun.active;}
  if(left===0){if(syncBatchTotal>0&&syncWasPending){syncLastDone=syncBatchTotal;notify("All "+syncBatchTotal+" record"+(syncBatchTotal===1?"":"s")+" synced to Firebase ✔","success",5000);clearTimeout(syncLastDoneTimer);syncLastDoneTimer=setTimeout(()=>{syncLastDone=0;updatePendingPanel();},15000);}syncBatchTotal=0;syncDurations.length=0;syncWasPending=false;}
  else{syncBatchTotal=Math.max(syncBatchTotal,left);syncWasPending=true;syncLastDone=0;clearTimeout(syncLastDoneTimer);}
  const done=Math.max(0,syncBatchTotal-left),errors=jobs.filter(j=>j.lastError&&!(syncRun.active&&syncRun.id===j.id)).length;
  countNode.textContent=String(left);listNode.replaceChildren();renderSyncProgress(listNode,left,done,syncBatchTotal,errors);
  if(!left){if(!syncLastDone){const empty=document.createElement("p");empty.className="muted small-text";empty.textContent="No pending records. Everything is up to date.";listNode.append(empty);}}
  else{for(const job of jobs.slice(0,30)){const isActive=syncRun.active&&syncRun.id===job.id;const row=document.createElement("div");row.className="pending-sync-row"+(isActive?" is-active":"");const label=document.createElement("span");const group=job.collectionName==="bills"?"Bill":"Medicine";label.textContent=group+" · "+job.label;const state=document.createElement("b");state.textContent=isActive?"Syncing…":job.syncStage==="image"?"Image pending":job.lastError?"Sync error":"Pending";row.append(label,state);if(job.lastError&&!isActive){const detail=document.createElement("small");detail.className="pending-sync-error";detail.textContent=job.lastError;row.append(detail);}listNode.append(row);}if(left>30){const more=document.createElement("p");more.className="muted small-text";more.textContent="And "+(left-30)+" more pending records.";listNode.append(more);}}
  if(retry){const busy=retry.dataset.busy==="1";retry.disabled=busy||!left||!navigator.onLine;if(busy)retry.textContent="Syncing "+done+"/"+Math.max(syncBatchTotal,left)+"…";}
 }while(pendingPanelDirty);}catch(err){console.warn("Pending queue display:",err);}finally{pendingPanelBusy=false;}
}
// Coalesce rapid calls (import queues many records) into one render every ~350 ms.
function updatePendingPanel(){
 return new Promise(resolve=>{pendingPanelWaiters.push(resolve);if(pendingPanelTimer)return;const wait=Math.max(0,350-(Date.now()-pendingPanelLast));pendingPanelTimer=setTimeout(async()=>{pendingPanelTimer=null;const waiters=pendingPanelWaiters.splice(0);try{await renderPendingPanel();}finally{pendingPanelLast=Date.now();waiters.forEach(fn=>fn());}},wait);});
}
$("retryPendingSync")?.addEventListener("click",async()=>{const btn=$("retryPendingSync"),original=btn.textContent;btn.disabled=true;btn.dataset.busy="1";btn.textContent="Syncing…";const node=$("importStatus");if(node){node.textContent="Sync started. Sending pending medicines, bills and images to Firebase…";node.className="message warning";}notify("Sync started…","info",3000);try{syncBlocked=false;syncNotice="";status();ignoreSyncBackoff=true;await syncOnline();ignoreSyncBackoff=true;await flushQueue();const left=await listPendingMeta(localDB);const line=left.length?left.length+" item(s) remain pending. Open the pending list to see whether images or Firebase writes need attention.":"All pending records and images synced successfully.";if(node){node.textContent=line;node.className="message "+(left.length?"warning":"success");}notify(line,left.length?"warning":"success",8000);}catch(err){console.error("Manual sync retry:",err);const line="Sync failed: "+(err?.code||"")+" "+(err?.message||"Unknown error");if(node){node.textContent=line;node.className="message error";}notify(line,"error",10000);}finally{delete btn.dataset.busy;btn.textContent=original;await updatePendingPanel();}});
window.addEventListener("online",status);window.addEventListener("offline",status);status();
async function cacheAll(){const tx=localDB.transaction("medicines","readwrite");for(const m of medicines)if(m&&m.id)await tx.store.put(m);await tx.done;}
async function queueChange(id,type,data=null,collectionName="medicines"){const key=collectionName+":"+id;await localDB.put("pending",{id:key,targetId:id,collectionName,type,data,queuedAt:Date.now(),revision:crypto.randomUUID()});updatePendingPanel();}
async function reportQueuedWrite(id,collectionName,label){
 if(!navigator.onLine){notify(label+" saved on this device; waiting for internet to sync","info",4200);return;}
 try{await flushQueue();const pending=await localDB?.get("pending",collectionName+":"+id);notify(pending?label+" saved locally; Firebase sync is still pending":label+" synced successfully",pending?"warning":"success",4200);}
 catch(err){console.warn(label+" sync pending:",err);notify(label+" saved locally; cloud sync will retry when available","warning",4200);}
}
// ---- Sync queue (rewritten) ------------------------------------------------
// Rules of this queue:
//  * ONE bad job must never stop the other jobs (it is retried later with backoff).
//  * Every network step has a timeout, so a hung upload/write cannot freeze the queue.
//  * The queue is read one job at a time (never load every base64 image at once).
function withTimeout(promise,ms,label){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error(label+" timed out after "+Math.round(ms/1000)+"s"),{code:"sync-timeout"})),ms);})]).finally(()=>clearTimeout(timer));}
function cleanForFirestore(value){return JSON.parse(JSON.stringify(value??null));}
function safeDocId(id){const clean=String(id??"").replace(/\//g,"_").trim();return clean&&clean!=="."&&clean!==".."&&!/^__.*__$/.test(clean)?clean:"item-"+crypto.randomUUID();}
function syncBackoffMs(attempts){return Math.min(30000*Math.pow(2,Math.max(0,attempts-1)),3600000);}
function sameRevision(a,b){return !!a&&!!b&&(a.revision||a.queuedAt)===(b.revision||b.queuedAt);}
async function listPendingMeta(dbRef){
 const out=[];let cursor=await dbRef.transaction("pending").store.openCursor();
 while(cursor){const v=cursor.value||{};out.push({id:v.id,targetId:v.targetId,collectionName:v.collectionName,type:v.type,queuedAt:v.queuedAt||0,syncStage:v.syncStage,lastError:v.lastError,attempts:v.attempts||0,nextTry:v.nextTry||0,label:v.collectionName==="stock"?"Stock setup":(v.data?.name||v.data?.receiptNumber||v.targetId||v.id)});cursor=await cursor.continue();}
 return out;
}
// Big photos (several MB) make sync very slow; send a 1280px JPEG instead.
async function prepareUploadImage(dataUrl){
 if(typeof dataUrl!=="string"||dataUrl.length<=450000)return dataUrl;
 const small=await shrinkDataUrl(dataUrl,1280,.82);
 return small&&small.length<dataUrl.length?small:dataUrl;
}
async function uploadDataUrl(path,dataUrl){const imageRef=ref(storage,path);const body=await prepareUploadImage(dataUrl);await withTimeout(uploadString(imageRef,body,"data_url"),SYNC_IMAGE_TIMEOUT,"Image upload");return withTimeout(getDownloadURL(imageRef),15000,"Image URL");}
function shrinkDataUrl(dataUrl,maxSide,quality){
 return new Promise(resolve=>{
  try{const img=new Image();
   img.onload=()=>{try{const iw=img.naturalWidth||img.width||1,ih=img.naturalHeight||img.height||1,scale=Math.min(1,maxSide/Math.max(iw,ih)),w=Math.max(1,Math.round(iw*scale)),h=Math.max(1,Math.round(ih*scale));const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);resolve(canvas.toDataURL("image/jpeg",quality)||"");}catch(e){resolve("");}};
   img.onerror=()=>resolve("");img.src=dataUrl;
  }catch(e){resolve("");}
 });
}
// Fallback when Firebase Storage is not working: keep a small copy of the image inside the medicine record itself.
async function inlineImage(dataUrl){
 for(const [side,quality] of [[720,.7],[480,.6],[320,.5]]){const small=await shrinkDataUrl(dataUrl,side,quality);if(small&&small.length<=150000)return small;}
 return "";
}
// Append-only safety copy of every medicine change (rules: create only, never update/delete). Best effort: never blocks syncing.
async function logMedicineHistory(ownerUid,job,action,data,target){
 try{
  let snap=data;
  if(!snap){const cur=await getDoc(target);snap=cur.exists()?cur.data():null;}
  if(!snap)return;
  const slim=JSON.parse(JSON.stringify(snap,(k,v)=>(k==="image"||k==="imageUrl"||k==="imagePath")?undefined:v));
  const text=JSON.stringify(slim);if(text.length>400000)return;
  await setDoc(doc(db,"users",ownerUid,"medicineHistory",String(job.revision||crypto.randomUUID())),{medicineId:String(job.targetId||job.id||""),action,snapshot:slim,at:serverTimestamp()});
 }catch(err){console.warn("Medicine history not saved (ignored):",err?.code||err);}
}
async function syncOneJob(job,ownerUid,dbRef,run){
 const group=job.collectionName||"medicines",targetId=job.targetId||job.id;
 if(group==="stockMoves"){await stock.syncMove(job,ownerUid);return {keep:false};}
 if(group==="stock"){await stock.syncConfig(job,ownerUid);return {keep:false};}
 const target=doc(db,"users",ownerUid,group,targetId);
 if(group==="itemGroups"&&job.type!=="delete"){await setDoc(target,cleanForFirestore(job.data));return {keep:false};}
 if(job.type==="delete"){
  if(group==="bills"){const existing=await getDoc(target);if(existing.exists())await deleteDoc(target);}
  else{if(group==="medicines")await logMedicineHistory(ownerUid,job,"delete",null,target);await deleteDoc(target);}
  return {keep:false};
 }
 if(group==="bills"){
  const data=cleanForFirestore(job.data),existing=await getDoc(target);
  await setDoc(target,{...data,createdAt:existing.exists()?(existing.data().createdAt||serverTimestamp()):serverTimestamp()});
  return {keep:false};
 }
 if(group==="medicines"){
  const m=cleanForFirestore(job.data);await logMedicineHistory(ownerUid,job,"save",m,target);let imageFailed=false,imageError="";
  const upload=async(dataUrl,path)=>{
   if(USE_FIREBASE_STORAGE&&run.imageFailures<1&&Date.now()>=storageSkipUntil){
    syncRun.stage="uploading image…";updatePendingPanel();
    try{const url=await uploadDataUrl(path,dataUrl);run.imageFailures=0;return url;}
    catch(err){run.imageFailures++;storageFailedAt=Date.now();storageSkipUntil=storageFailedAt+300000;run.storageError=(err?.code||"storage-error")+": "+(err?.message||"image upload failed");console.warn("Storage upload failed, using inline image:",targetId,err);}
   }
   syncRun.stage="compressing image…";updatePendingPanel();
   const inline=await inlineImage(dataUrl);
   if(inline){run.inlineCount=(run.inlineCount||0)+1;return inline;}
   imageFailed=true;imageError=run.storageError||"image could not be prepared for sync";return "";
  };
  if(Array.isArray(m.packagings)){
   for(const pack of m.packagings){if(pack&&typeof pack.image==="string"&&pack.image.startsWith("data:"))pack.image=await upload(pack.image,"users/"+ownerUid+"/medicines/"+targetId+"/packagings/"+pack.id+".png");}
   const current=m.packagings.find(p=>p&&p.isCurrent);if(current)m.image=current.image||"";
  }
  if(typeof m.image==="string"&&m.image.startsWith("data:"))m.image=await upload(m.image,"users/"+ownerUid+"/medicines/"+targetId+".png");
  // The current packing photo is also stored as m.image; keep only one copy in the cloud record (normalizeMedicine restores it).
  const cloudDoc=(Array.isArray(m.packagings)&&m.packagings.some(p=>p&&p.image))?{...m,image:""}:m;
  const bytes=new Blob([JSON.stringify(cloudDoc)]).size;
  if(bytes>950000)throw Object.assign(new Error("Medicine record is "+Math.round(bytes/1024)+" KB; Firestore allows about 1 MB per record. Remove very large fields/images."),{code:"record-too-large"});
  await withTimeout(setDoc(target,cloudDoc),30000,"Firestore write");
  if(!imageFailed&&localDB===dbRef){const latest=await dbRef.get("pending",job.id);if(sameRevision(latest,job))await dbRef.put("medicines",m);}
  return {keep:imageFailed,imageError};
 }
 await setDoc(target,cleanForFirestore(job.data));
 return {keep:false};
}
async function flushQueue(){
 if(!currentUser||!navigator.onLine||!localDB||syncBlocked)return;
 if(syncPromise&&syncOwnerUid!==currentUser.uid)await syncPromise.catch(()=>{});
 if(syncPromise)return syncPromise;
 const ownerUid=currentUser.uid,dbRef=localDB,force=ignoreSyncBackoff;ignoreSyncBackoff=false;syncOwnerUid=ownerUid;
 syncPromise=(async()=>{
  const epochSnap=await getDoc(doc(db,"users",ownerUid));const cloudEpoch=epochSnap.data()?.dataEpoch;
  if(!cloudEpoch||cloudEpoch!==accountEpoch){syncBlocked=true;syncNotice="Local and cloud account versions differ or are not initialized. Local records and pending uploads are preserved; syncing is paused for safe recovery.";status();throw new Error(syncNotice);}
  const metas=(await listPendingMeta(dbRef)).sort((a,b)=>a.queuedAt-b.queuedAt);
  if(force&&Date.now()-storageFailedAt>60000)storageSkipUntil=0;
  syncRun={active:true,list:metas,doneIds:new Set(),id:"",label:"",stage:"",jobStart:0};updatePendingPanel();
  const run={imageFailures:0,inlineCount:0,storageError:""};let consecutiveTimeouts=0,consecutiveDenied=0;
  for(const meta of metas){
   if(!navigator.onLine||!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)break;
   if(!force&&meta.nextTry&&meta.nextTry>Date.now())continue;
   const job=await dbRef.get("pending",meta.id);if(!job){syncRun.doneIds.add(meta.id);continue;}
   syncRun.id=meta.id;syncRun.label=meta.label;syncRun.stage="saving to Firebase…";syncRun.jobStart=Date.now();updatePendingPanel();
   const group=job.collectionName||"medicines",targetId=job.targetId||job.id;
   try{
    const result=await withTimeout(syncOneJob(job,ownerUid,dbRef,run),SYNC_JOB_TIMEOUT,"Sync of "+group+"/"+targetId);
    if(localDB===dbRef&&currentUser?.uid===ownerUid){
     const latest=await dbRef.get("pending",job.id);
     if(sameRevision(latest,job)){
      if(result.keep){const attempts=(latest.attempts||0)+1,msg="Medicine saved to Firestore; image not uploaded yet ("+result.imageError+"). Check Firebase Storage is enabled and its rules/quota.";await dbRef.put("pending",{...latest,syncStage:"image",attempts,nextTry:Date.now()+syncBackoffMs(attempts),lastError:msg});meta.syncStage="image";meta.lastError=msg;}
      else{await dbRef.delete("pending",job.id);syncRun.doneIds.add(meta.id);syncDurations.push(Date.now()-syncRun.jobStart);if(syncDurations.length>8)syncDurations.shift();}
     }
    }
    consecutiveTimeouts=0;consecutiveDenied=0;
   }catch(err){
    console.warn("Sync will retry:",group,targetId,err);
    const code=err?.code||"sync-error";
    try{const latest=await dbRef.get("pending",job.id);if(latest){const attempts=(latest.attempts||0)+1;meta.lastError=code+": "+(err?.message||"Unknown sync error");await dbRef.put("pending",{...latest,attempts,nextTry:Date.now()+syncBackoffMs(attempts),lastError:meta.lastError});}}catch(updateErr){console.warn("Could not save sync error:",updateErr);}
    if(code==="permission-denied"){
     if(group==="bills"&&job.type==="delete"){
      try{
       let rejectedBill=job.data;if(!rejectedBill){const cloudBill=await getDoc(doc(db,"users",ownerUid,"bills",targetId));rejectedBill=cloudBill.exists()?cloudBill.data():null;}
       if(rejectedBill){await dbRef.put("bills",rejectedBill);savedBills=[rejectedBill,...savedBills.filter(x=>x.id!==targetId)];}
       await dbRef.delete("pending",job.id);
       syncNotice="Firebase ne bill deletion reject kar di (1-hour limit ya permission). Bill history mein restore kar diya gaya hai.";
       renderBillingHistory();
      }catch(restoreErr){console.warn("Could not restore rejected bill deletion:",restoreErr);}
      continue;
     }
     if(group==="bills"){
      try{
       const cloudBill=await getDoc(doc(db,"users",ownerUid,"bills",targetId));
       if(cloudBill.exists()){const original=cloudBill.data();await dbRef.put("bills",original);savedBills=[original,...savedBills.filter(x=>x.id!==targetId)];await dbRef.delete("pending",job.id);syncRun.doneIds.add(meta.id);syncNotice="Firebase ne bill "+(job.data?.receiptNumber||targetId)+" ki tabdeeli reject kar di (1 ghante ki hadd guzar chuki). Purana bill wapas bahal kar diya gaya hai.";renderBillingHistory();continue;}
      }catch(restoreErr){console.warn("Could not restore rejected bill edit:",restoreErr);}
      syncNotice="Firebase rules ne ek bill reject kar di ("+(job.data?.receiptNumber||targetId)+"). Baqi medicines/bills sync hoti rahengi; us bill ka error pending list mein dekhein.";continue;
     }
     if(++consecutiveDenied>=3){syncBlocked=true;syncNotice="Cloud sync is blocked by Firebase permissions. Pending data is preserved locally; check Firebase rules and configuration.";status();break;}
     continue;
    }
    if(["unavailable","deadline-exceeded","auth/network-request-failed"].includes(code)||!navigator.onLine)break;
    if(code==="sync-timeout"&&++consecutiveTimeouts>=3)break;
   }
  }
  if(run.inlineCount>0&&Date.now()-lastStorageWarnAt>600000){lastStorageWarnAt=Date.now();notify("Firebase Storage is not accepting uploads ("+(run.storageError||"unknown error")+"). Images were saved inside Firestore in a smaller size so your data still syncs. Please check Storage in Firebase Console.","warning",12000);}
 })().finally(()=>{
  syncPromise=null;syncOwnerUid=null;try{stock.refresh();}catch(e){}syncRun={active:false,list:[],doneIds:new Set(),id:"",label:"",stage:"",jobStart:0};updatePendingPanel();
  if(syncRetryTimer){clearTimeout(syncRetryTimer);syncRetryTimer=null;}
  if(!syncBlocked&&currentUser?.uid===ownerUid&&navigator.onLine&&localDB===dbRef){
   listPendingMeta(dbRef).then(jobs=>{
    if(jobs.length){const delay=syncRetryDelay;syncRetryDelay=Math.min(syncRetryDelay*2,60000);syncRetryTimer=setTimeout(()=>{if(currentUser?.uid===ownerUid&&navigator.onLine)syncOnline().catch(err=>console.warn("Scheduled sync retry:",err));},delay);}
    else syncRetryDelay=5000;
   }).catch(err=>console.warn("Could not inspect pending sync queue:",err));
  }
 });
 return syncPromise;
}
async function syncOnline(){if(!currentUser||!navigator.onLine)return;if(!accountEpoch&&localDB)await ensureAccountEpoch(currentUser.uid,localDB);await flushQueue();if(!unsubscribe&&!syncBlocked)startCloudSync(currentUser);}
window.addEventListener("offline",()=>{if(currentUser&&savedBills)renderBillingHistory();});window.addEventListener("online",()=>{if(currentUser)startBillingHistory();});
window.addEventListener("online",()=>{status();syncRetryDelay=5000;syncOnline().catch(err=>console.warn("Online sync:",err));});
window.addEventListener("pageshow",()=>{if(navigator.onLine)syncOnline().catch(err=>console.warn("Page-show sync:",err));});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&navigator.onLine)syncOnline().catch(err=>console.warn("Visibility sync:",err));});
setInterval(()=>{if(navigator.onLine&&currentUser&&localDB)syncOnline().catch(err=>console.warn("Background sync check:",err));},30000);
function billNumberValue(receipt){const m=/^B-(\d{1,9})$/.exec(String(receipt||""));return m?Number(m[1]):0;}
// Receipt numbers come from one shared counter in Firestore so phone / Chrome / Edge never reuse a number.
// If Firebase cannot be reached the device counter is used (and the bills already synced to this device).
async function nextBillNumber(){
 const localBills=localDB?await localDB.getAll("bills"):[];
 const base=Math.max(Number(await localDB.get("meta","billCounter"))||0,...localBills.map(x=>billNumberValue(x?.receiptNumber)),0);
 let next=base+1;
 if(currentUser&&navigator.onLine){
  try{
   const uid=currentUser.uid,counterRef=doc(db,"users",uid,"meta","billCounter");let cloudMax=null;
   for(let attempt=0;attempt<2;attempt++){
    try{
     next=await withTimeout(runTransaction(db,async tx=>{
      const snap=await tx.get(counterRef);
      if(!snap.exists()&&cloudMax===null)throw Object.assign(new Error("seed"),{code:"need-seed"});
      const stored=snap.exists()?Number(snap.data().value)||0:0;
      const n=Math.max(stored,cloudMax||0,base)+1;tx.set(counterRef,{value:n});return n;
     }),6000,"Bill number");break;
    }catch(err){
     if(err?.code!=="need-seed"||attempt===1)throw err;
     const all=await withTimeout(getDocs(collection(db,"users",uid,"bills")),10000,"Bill list");cloudMax=0;all.forEach(d=>{cloudMax=Math.max(cloudMax,billNumberValue(d.data()?.receiptNumber));});
    }
   }
  }catch(err){console.warn("Shared bill counter unavailable; using this device's counter:",err);next=base+1;}
 }
 await localDB.put("meta",next,"billCounter");
 return "B-"+String(next).padStart(6,"0");
}
async function loadLocal(){medicines=await localDB.getAll("medicines");renderMedicines();await updatePendingPanel();}
const UNIT_OPTIONS=["Tablet","Strip","Capsule","Injection","Bottle","Syrup","Packet","Box","Piece","Pack"];
function normalizeMedicine(m){if(!m||typeof m!=="object")return null;if(!m.unit||!Number.isFinite(Number(m.price))){const unit=Number(m.stripPrice)>0&&!Number(m.tabletPrice)?"Strip":"Tablet";m={...m,unit:m.unit||unit,price:Number(m.price??(unit==="Strip"?m.stripPrice:m.tabletPrice))||0};}const n={...m,tags:Array.isArray(m.tags)?m.tags:[],roundingAllowed:m.roundingAllowed===true};const medicineKey=String(n.id||"unknown");let p=Array.isArray(m.packagings)?m.packagings.filter(x=>x&&typeof x==="object").map((x,index)=>({...x,id:x.id||("packing-"+medicineKey+"-"+index),name:String(x.name||x.unit||"Packing"),unit:x.unit||n.unit,price:Math.max(0,Number(x.price??n.price)||0),image:typeof x.image==="string"?x.image:"",createdAt:Number(x.createdAt)||Number(m.updatedAt)||0,isCurrent:x.isCurrent===true,active:x.active===undefined?x.isCurrent===true:x.active!==false})):[];if(!p.length&&n.image)p=[{id:"legacy-current-"+medicineKey,name:"Current Packing",unit:n.unit,price:n.price,image:n.image,createdAt:Number(m.updatedAt)||0,isCurrent:true,active:true}];if(p.length){if(!p.some(x=>x.active&&x.isCurrent)){const f=p.find(x=>x.isCurrent&&x.active)||p.find(x=>x.active)||p.find(x=>x.isCurrent)||p[0];p=p.map(x=>({...x,isCurrent:x.id===f.id}));}const c=p.find(x=>x.isCurrent)||p[0];p=p.map(x=>({...x,isCurrent:x.id===c.id,active:x.id===c.id?true:x.active}));n.image=c.image||"";n.unit=c.unit||n.unit;n.price=Number(c.price)||0;}n.packagings=p;return n;}
function medicineMatches(m,q){if(!m||typeof m!=="object")return false;const term=String(q||"").trim().toLowerCase();return !term||[m.name,...asArray(m.tags)].some(v=>String(v||"").toLowerCase().includes(term));}
function appendSearchHighlight(target,value,query){target.textContent="";const text=String(value??""),term=String(query||"").trim();if(!term){target.textContent=text;return;}const lower=text.toLowerCase(),needle=term.toLowerCase();let cursor=0,index=0;while((index=lower.indexOf(needle,cursor))!==-1){target.append(document.createTextNode(text.slice(cursor,index)));const mark=document.createElement("mark");mark.className="search-match";mark.textContent=text.slice(index,index+term.length);target.append(mark);cursor=index+term.length;}target.append(document.createTextNode(text.slice(cursor)));}
function resetMedicineImagePreview(){$("medicineForm")?.classList.remove("image-chosen");medicineImageDraft="";medicineImageRotation=0;medicineImageCrop=false;const preview=$("medicineImagePreview");if(preview){preview.innerHTML="";preview.classList.add("hidden");}const picker=$("medicineImagePicker");if(picker)picker.classList.remove("has-image");const change=$("changeMedicineImage");if(change)change.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M20 16.5v2A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5v-2"/></svg><span>Upload image</span>';}
function showMedicineImagePreview(src){medicineImageDraft=src;const preview=$("medicineImagePreview");if(!preview)return;preview.innerHTML="";const img=document.createElement("img");img.src=src;img.alt="Selected medicine image";const edit=document.createElement("button");edit.type="button";edit.className="image-edit-open";edit.textContent="Edit image";edit.onclick=openMedicineImageEditor;preview.append(img,edit);preview.classList.remove("hidden");$("medicineImagePicker")?.classList.add("has-image");const change=$("changeMedicineImage");if(change)change.textContent="Change image";}
function openMedicineImageEditor(){
 if(!medicineModeEnabled||!medicineImageDraft)return;
 const overlay=document.createElement("div");overlay.className="medicine-editor-overlay";const wrap=document.createElement("div");wrap.className="medicine-editor";
 const preview=document.createElement("div");preview.className="medicine-editor-preview";
 const img=document.createElement("img");img.src=medicineImageDraft;img.alt="Image editor preview";preview.append(img);
 const controls=document.createElement("div");controls.className="medicine-editor-controls";
 const left=document.createElement("button"),right=document.createElement("button"),crop=document.createElement("button");
 [left,right,crop].forEach(b=>{b.type="button";b.className="secondary";});
 left.textContent="↶ Rotate left";right.textContent="↷ Rotate right";crop.textContent="Square crop: OFF";
 left.onclick=()=>{medicineImageRotation=(medicineImageRotation+270)%360;img.style.transform="rotate("+medicineImageRotation+"deg)";};
 right.onclick=()=>{medicineImageRotation=(medicineImageRotation+90)%360;img.style.transform="rotate("+medicineImageRotation+"deg)";};
 crop.onclick=()=>{medicineImageCrop=!medicineImageCrop;crop.textContent=medicineImageCrop?"Square crop: ON":"Square crop: OFF";preview.classList.toggle("square-crop",medicineImageCrop);};
 controls.append(left,right,crop);
 const note=document.createElement("p");note.className="muted small-text";note.textContent="Rotate the image and optionally crop it to a square before saving.";
 const actions=document.createElement("div");actions.className="modal-actions";
 const cancel=document.createElement("button"),apply=document.createElement("button");cancel.type=apply.type="button";cancel.className="secondary";apply.className="primary";cancel.textContent="Cancel";apply.textContent="Apply image";
 cancel.onclick=()=>overlay.remove();
 apply.onclick=()=>{
  const source=new Image();source.onload=()=>{
   const radians=medicineImageRotation*Math.PI/180,sw=source.width,sh=source.height;
   const rw=Math.abs(Math.cos(radians))*sw+Math.abs(Math.sin(radians))*sh,rh=Math.abs(Math.sin(radians))*sw+Math.abs(Math.cos(radians))*sh;
   const rotated=document.createElement("canvas");rotated.width=Math.ceil(rw);rotated.height=Math.ceil(rh);
   const ctx=rotated.getContext("2d");ctx.translate(rotated.width/2,rotated.height/2);ctx.rotate(radians);ctx.drawImage(source,-sw/2,-sh/2);
   let output=rotated;
   if(medicineImageCrop){const side=Math.min(rotated.width,rotated.height),x=Math.floor((rotated.width-side)/2),y=Math.floor((rotated.height-side)/2),cropped=document.createElement("canvas");cropped.width=side;cropped.height=side;cropped.getContext("2d").drawImage(rotated,x,y,side,side,0,0,side,side);output=cropped;}
   const scale=Math.min(1,1200/Math.max(output.width,output.height)),finalCanvas=document.createElement("canvas");finalCanvas.width=Math.max(1,Math.round(output.width*scale));finalCanvas.height=Math.max(1,Math.round(output.height*scale));finalCanvas.getContext("2d").drawImage(output,0,0,finalCanvas.width,finalCanvas.height);
   showMedicineImagePreview(finalCanvas.toDataURL("image/png"));$("medicineImage").value="";medicineImageRotation=0;medicineImageCrop=false;overlay.remove();
  };source.onerror=()=>alert("Could not read this image.");source.src=medicineImageDraft;
 };
 actions.append(cancel,apply);wrap.append(preview,controls,note,actions);overlay.append(wrap);document.body.append(overlay);
}
function openAddMedicine(prefill=""){
 if(!medicineModeEnabled||!currentUser||!localDB)return;
 $("medicineForm").reset();$("medicineId").value="";$("medicineName").value=prefill;resetMedicineImagePreview();$("medicinePackagings")?.classList.add("hidden");$("medicineImageMode").value="replace";showNewPackingFields();
 $("medicineForm").querySelector('button[type="submit"]').textContent="Save medicine";
 show("medicineForm",true);openAppModal($("medicineForm"),"Add Medicine","","medicine");
 $("medicineName").focus();
}
function closeMedicineModal(){
 $("medicineForm").reset();$("medicineId").value="";resetMedicineImagePreview();$("medicinePackagings")?.classList.add("hidden");showNewPackingFields();
 $("medicineForm").querySelector('button[type="submit"]').textContent="Save medicine";
 closeAppModal();show("medicineForm",false);
}
function emptyAction(message,label,prefill=""){
 const box=document.createElement("div");box.className="empty-state";const title=document.createElement("b");title.textContent=message;box.append(title);
 if(medicineModeEnabled){const action=document.createElement("button");action.type="button";action.className="primary";action.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span></span>';action.querySelector("span").textContent=String(label).replace(/^＋\s*/,"");action.onclick=()=>openAddMedicine(prefill);box.append(action);}return box;
}
let medicineViewMode="list";
function medicineSortTime(m){const value=m?.createdAt??m?.updatedAt??0;if(typeof value==="number")return value;if(value?.toMillis)return value.toMillis();const parsed=Date.parse(value);return Number.isFinite(parsed)?parsed:0;}
function setMedicineView(mode){medicineViewMode=mode==="grid"?"grid":"list";const list=$("medicineList");if(list)list.classList.toggle("grid-view",medicineViewMode==="grid");const listBtn=$("medicineListView"),gridBtn=$("medicineGridView");if(listBtn){listBtn.classList.toggle("active",medicineViewMode==="list");listBtn.setAttribute("aria-pressed",String(medicineViewMode==="list"));}if(gridBtn){gridBtn.classList.toggle("active",medicineViewMode==="grid");gridBtn.setAttribute("aria-pressed",String(medicineViewMode==="grid"));}renderMedicines($("medicineSearch")?.value||"");}
$("medicineListView")?.addEventListener("click",()=>setMedicineView("list"));$("medicineGridView")?.addEventListener("click",()=>setMedicineView("grid"));
function renderMedicines(filter=""){
 const list=$("medicineList");if(!list)return;list.innerHTML="";list.classList.toggle("grid-view",medicineViewMode==="grid");medicines=asArray(medicines).map(normalizeMedicine).filter(Boolean).sort((a,b)=>medicineSortTime(b)-medicineSortTime(a));$("addMedicineBtn").disabled=!medicineModeEnabled;$("addMedicineBtn").classList.toggle("hidden",!medicineModeEnabled);
 const count=$("medicineCount");if(count){count.querySelector("b").textContent=medicines.length.toLocaleString("en-PK");count.querySelector("span").textContent=medicines.length===1?"Medicine":"Medicines";}
 const filtered=medicines.filter(m=>medicineMatches(m,filter)),visible=filtered.slice(0,medicineVisibleCount);
 visible.forEach(m=>{
  const el=document.createElement("article");el.className="medicine-card"+(medicineViewMode==="grid"?" medicine-grid-card":"");
  const gridCard=medicineViewMode==="grid";
  const imageMarkup=m.image?'<img alt="">':'<div class="medicine-placeholder">✚</div>';
  const editMarkup='<button class="tiny edit" type="button"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg><span>Edit</span></button>';
  const deleteMarkup='<button class="tiny danger del" type="button" aria-label="Delete medicine" title="Delete medicine"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M9 6V4h6v2m3 0-1 14H7L6 6m4 4v7m4-7v7"/></svg></button>';
  if(gridCard){
   el.innerHTML='<div class="medicine-media">'+imageMarkup+(medicineModeEnabled?deleteMarkup:'')+'</div><div class="medicine-card-details"><div class="medicine-info"><b></b><small class="medicine-meta"></small><span class="medicine-tags"></span></div>'+(medicineModeEnabled?'<div class="card-actions">'+editMarkup+'</div>':'')+'</div>';
  }else{
   el.innerHTML=imageMarkup+'<div class="medicine-info"><b></b><small class="medicine-meta"></small><span class="medicine-tags"></span></div>'+(medicineModeEnabled?'<div class="card-actions">'+editMarkup+deleteMarkup+'</div>':'');
  }
  if(m.image){const img=el.querySelector("img");img.src=m.image;img.loading="lazy";img.alt=m.name;}
  appendSearchHighlight(el.querySelector(".medicine-info b"),m.name,filter);el.querySelector(".medicine-meta").textContent=m.unit+" · "+medicinePriceText(m.price);
  const tagWrap=el.querySelector(".medicine-tags"),tagQuery=String(filter||"").trim().toLowerCase();if(tagQuery){asArray(m.tags).filter(tag=>String(tag||"").toLowerCase().includes(tagQuery)).forEach(tag=>{const chip=document.createElement("span");chip.className="medicine-tag";appendSearchHighlight(chip,tag,filter);tagWrap.append(chip);});}if(!tagWrap.childElementCount)tagWrap.remove();
  if(medicineModeEnabled){const edit=el.querySelector(".edit"),del=el.querySelector(".del");edit.type="button";del.type="button";edit.onclick=()=>editMedicine(m);del.onclick=()=>removeMedicine(m.id);}list.append(el);
 });
 if(!filtered.length){if(medicineModeEnabled)list.append(emptyAction(filter?"Medicine not found":"No medicines added yet",filter?"＋ Add new medicine":"＋ Add medicine",filter.trim()));else{const empty=document.createElement("div");empty.className="empty-state";const title=document.createElement("b");title.textContent=filter?"Medicine not found":"No medicines available";empty.append(title);list.append(empty);}}
 const more=$("loadMoreMedicines");if(more){const remaining=filtered.length-visible.length;more.classList.toggle("hidden",remaining<=0);more.textContent=remaining>0?"Load More · "+Math.min(9,remaining)+" more":"Load More";}
}
function packVariant(m,pack){return {...m,price:pack.price,unit:pack.unit||m.unit,image:pack.image||m.image,packId:pack.id,packName:pack.name,displayName:m.name+" ("+(pack.name||"packing")+")"};}
function choosePacking(m,title,onPick){
 const packs=activePacks(m);if(packs.length<2){onPick(m);return;}
 const box=document.createElement("div");box.className="pack-picker";const lab=document.createElement("p");lab.className="pack-picker-label";lab.textContent="Choose packing";box.append(lab);
 packs.slice().sort((x,y)=>(y.isCurrent-x.isCurrent)||(y.createdAt||0)-(x.createdAt||0)).forEach(pack=>{
  const b=document.createElement("button");b.type="button";b.className="pack-option";
  const im=pack.image?document.createElement("img"):document.createElement("span");im.className="pack-option-image";if(pack.image){im.src=pack.image;im.alt="";}else im.textContent="✚";
  const t=document.createElement("span");t.className="pack-option-text";const n=document.createElement("b");n.textContent=(pack.name||"Packing")+" · "+(pack.unit||"Unit");const s=document.createElement("small");s.textContent=medicinePriceText(pack.price);t.append(n,s);
  b.append(im,t);b.onclick=()=>{closeAppModal();setTimeout(()=>onPick(packVariant(m,pack)),0);};box.append(b);
 });
 openAppModal(box,title,m.name,"quantity");
 setTimeout(()=>box.querySelector(".pack-option")?.focus(),0);
}
function askBillQuantity(m){
 if(!m||typeof m!=="object")return;bill=asArray(bill).filter(x=>x&&typeof x==="object");
 const box=document.createElement("div");box.className="quantity-prompt";
 const label=document.createElement("label");label.textContent="Quantity";
 const input=document.createElement("input");input.type="number";input.min="1";input.step="1";input.value="1";input.inputMode="numeric";input.className="quantity-prompt-input";
 const actions=document.createElement("div");actions.className="modal-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
 const add=document.createElement("button");add.type="button";add.className="primary";add.textContent="Add medicine";
 actions.append(cancel,add);box.append(label,input,actions);
 openAppModal(box,"Add Medicine",(m.displayName||m.name)+" · "+medicinePriceText(m.price??m.tabletPrice),"quantity");
 const finish=()=>closeAppModal();
 cancel.onclick=finish;
 add.onclick=()=>{
  const qty=Math.floor(Number(input.value));
  if(!Number.isFinite(qty)||qty<1){input.focus();return;}
  const existing=bill.find(x=>x.id===m.id&&(x.packId||"")===(m.packId||""));
  if(existing)existing.qty+=qty;
  else bill.push({id:m.id,...(m.packId?{packId:m.packId}:{}),name:m.displayName||m.name,unit:m.unit||"Tablet",qty,price:Number(m.price??m.tabletPrice)||0,roundingAllowed:m.roundingAllowed===true,adjustment:0});
  clearMedicineRounding();renderBill();persistActiveDraft().catch(console.warn);notify((m.displayName||m.name)+" added to bill","success",2400);$("billSearch").value="";renderBillSearch("");finish();
  setTimeout(()=>{if($("billingPage")&&!$("billingPage").classList.contains("hidden")&&$("appModal").classList.contains("hidden")){$("billSearch").focus();$("billSearch").select();}},80);
 };
 input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();add.click();}});
 setTimeout(()=>{input.focus();input.select();},0);
}
function renderBillSearch(q=""){
 const list=$("billMedicineList");if(!list)return;list.innerHTML="";billSearchActiveIndex=-1;medicines=asArray(medicines).filter(m=>m&&typeof m==="object");
 const matches=medicines.filter(m=>medicineMatches(m,q)).sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),undefined,{sensitivity:"base",numeric:true}));
 matches.forEach(m=>{
  const row=document.createElement("div");row.className="bill-option";row.setAttribute("role","option");row.setAttribute("aria-selected","false");
  const image=m.image?document.createElement("img"):document.createElement("div");
  image.className=m.image?"bill-medicine-image":"bill-medicine-placeholder";
  if(m.image){image.src=m.image;image.alt=m.name;image.loading="lazy";}
  else image.textContent="✚";
  const info=document.createElement("div");info.className="bill-medicine-info";info.innerHTML="<b></b><small></small>";
  appendSearchHighlight(info.querySelector("b"),m.name,q);
  const meta=info.querySelector("small");meta.textContent=(m.unit||"Tablet")+" · "+medicinePriceText(m.price??m.tabletPrice);
  const tagQuery=String(q||"").trim().toLowerCase();if(tagQuery){asArray(m.tags).filter(tag=>String(tag||"").toLowerCase().includes(tagQuery)).forEach(tag=>{const chip=document.createElement("span");chip.className="medicine-tag";appendSearchHighlight(chip,tag,q);info.append(chip);});}
  const btn=document.createElement("button");btn.type="button";btn.className="tiny add-bill";btn.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add</span>';
  btn.onclick=()=>{notify(m.name+" selected","info",2200);choosePacking(m,"Add Medicine",askBillQuantity);};
  row.append(image,info,btn);list.append(row);
 });
 if(!matches.length){
  const box=document.createElement("div");box.className="empty-state";
  const title=document.createElement("b");title.textContent=medicines.length?(q.trim()?"Medicine not found":"No medicines available"):"Add your medicines before creating a bill.";
  box.append(title);
  if(medicineModeEnabled){
   const action=document.createElement("button");action.type="button";action.className="primary";action.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Add New Medicine</span>';
   action.onclick=()=>{document.querySelector('.nav[data-page="medicines"]').click();openAddMedicine(q.trim());};
   box.append(action);
  }
  box.classList.add("bill-search-empty");list.append(box);
 }
}
function roundingSuggestion(total){
 if(!Number.isFinite(total)||total<=0)return 0;
 // Up to 2499.99 -> next 50; 2500 through 4000 -> next 100.
 // Above 4000, retain the existing 500/1000-if-close, otherwise next-100 rule.
 const amount=Math.round(total*100)/100;
 const ceilMultiple=(value,step)=>Math.ceil((value-0.0000001)/step)*step;
 let target;
 if(amount<2500)target=ceilMultiple(amount,50);
 else if(amount<=4000)target=ceilMultiple(amount,100);
 else{
  const next500=ceilMultiple(amount,500);
  const difference=next500-amount;
  target=difference>0&&difference<=150?next500:ceilMultiple(amount,100);
 }
 return Math.max(0,Number((target-amount).toFixed(2)));
}
function clearMedicineRounding(){
 roundingApplied=0;roundingBase=null;
 bill.forEach(item=>{if(item.kind!=="custom")item.adjustment=0;});
}
function billItemTotal(item){return Math.max(0,Number(item?.qty)||0)*Math.max(0,Number(item?.price)||0)+(Number(item?.adjustment)||0);}
function openCustomItemForm(){
 const form=document.createElement("form");form.className="custom-item-form";form.noValidate=true;
 const nameLabel=document.createElement("label");nameLabel.className="custom-item-name-field";nameLabel.textContent="Item name";
 const name=document.createElement("input");name.type="text";name.maxLength=80;name.placeholder="e.g. Dressing Fee";name.required=true;name.autocomplete="off";nameLabel.append(name);
 const type=document.createElement("div");type.className="custom-item-type";type.setAttribute("role","group");type.setAttribute("aria-label","Charge type");
 let entryType="fixed";
 const fixedButton=document.createElement("button");fixedButton.type="button";fixedButton.className="custom-item-type-option";fixedButton.textContent="Fixed amount";
 const quantityButton=document.createElement("button");quantityButton.type="button";quantityButton.className="custom-item-type-option";quantityButton.textContent="By quantity";
 type.append(fixedButton,quantityButton);
 const amountLabel=document.createElement("label");amountLabel.className="custom-item-field";amountLabel.textContent="Total amount";
 const amount=document.createElement("input");amount.type="number";amount.min="0.01";amount.step="1";amount.placeholder="Rs. 500";amount.required=true;amountLabel.append(amount);
 const details=document.createElement("div");details.className="custom-item-quantity-fields hidden";
 const qtyLabel=document.createElement("label");qtyLabel.textContent="Quantity";
 const qty=document.createElement("input");qty.type="number";qty.min="1";qty.step="1";qty.value="1";qty.required=true;qtyLabel.append(qty);
 const unitLabel=document.createElement("label");unitLabel.textContent="Unit";
 const unit=document.createElement("select");UNIT_OPTIONS.forEach(value=>{const option=document.createElement("option");option.value=value;option.textContent=value;unit.append(option);});unit.value="Piece";unitLabel.append(unit);
 const priceLabel=document.createElement("label");priceLabel.textContent="Price per unit";
 const price=document.createElement("input");price.type="number";price.min="0.01";price.step="1";price.placeholder="Rs. 250";price.required=true;priceLabel.append(price);
 details.append(qtyLabel,unitLabel,priceLabel);
 const actions=document.createElement("div");actions.className="modal-actions custom-item-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
 const add=document.createElement("button");add.type="submit";add.className="primary";add.textContent="Add Item";
 actions.append(cancel,add);form.append(nameLabel,type,amountLabel,details,actions);
 function updateMode(){
  const quantityMode=entryType==="quantity";amountLabel.classList.toggle("hidden",quantityMode);details.classList.toggle("hidden",!quantityMode);
  amount.required=!quantityMode;qty.required=quantityMode;price.required=quantityMode;
  fixedButton.classList.toggle("active",!quantityMode);quantityButton.classList.toggle("active",quantityMode);
  fixedButton.setAttribute("aria-pressed",String(!quantityMode));quantityButton.setAttribute("aria-pressed",String(quantityMode));
 }
 fixedButton.onclick=()=>{entryType="fixed";updateMode();amount.focus();};
 quantityButton.onclick=()=>{entryType="quantity";updateMode();qty.focus();};
 cancel.onclick=()=>closeAppModal();
 form.addEventListener("submit",event=>{
  event.preventDefault();
  const itemName=name.value.trim();if(!itemName){name.focus();return;}
  let item;
  if(entryType==="fixed"){
   const total=Number(amount.value);if(!Number.isFinite(total)||total<=0){amount.focus();return;}
   item={id:crypto.randomUUID(),kind:"custom",name:itemName,unit:"Charge",qty:1,price:total,isFixedCharge:true,roundingAllowed:false,adjustment:0};
  }else{
   const quantity=Number(qty.value),unitPrice=Number(price.value);
   if(!Number.isInteger(quantity)||quantity<1){qty.focus();return;}
   if(!Number.isFinite(unitPrice)||unitPrice<=0){price.focus();return;}
   item={id:crypto.randomUUID(),kind:"custom",name:itemName,unit:unit.value,qty:quantity,price:unitPrice,isFixedCharge:false,roundingAllowed:false,adjustment:0};
  }
  bill.push(item);renderBill();persistActiveDraft().catch(console.warn);notify("Custom item added to bill","success",2400);closeAppModal();
 });
 updateMode();
 openAppModal(form,"Add Custom Item","Add a charge to this bill.","custom-item");
 setTimeout(()=>name.focus(),0);
}
function applyMedicineRounding(extra){
 bill=asArray(bill).filter(x=>x&&typeof x==="object");
 const extraCents=Math.round((Number(extra)||0)*100);
 if(extraCents<=0)return null;
 const eligible=bill.map((item,index)=>({item,index,lineCents:Math.round((Number(item.price||0)*Number(item.qty||0))*100)}))
  .filter(entry=>entry.item.kind!=="custom"&&entry.item.roundingAllowed).sort((a,b)=>b.lineCents-a.lineCents);
 if(!eligible.length)return null;
 const needed=entry=>((500-((entry.lineCents%500)+500)%500)%500);
 // Search every eligible medicine with dynamic programming, not a fixed 3-item limit.
 const reachable=new Map([[0,[]]]);
 for(const entry of eligible){
  const amount=needed(entry);
  const states=Array.from(reachable.entries());
  for(const [sum,chosen] of states){
   const nextSum=sum+amount;
   if(nextSum>extraCents)continue;
   const nextChosen=chosen.concat(entry);
   const existing=reachable.get(nextSum);
   if(!existing||nextChosen.length>existing.length)reachable.set(nextSum,nextChosen);
  }
 }
 let selected=null,selectedNeed=-1;
 for(const [sum,chosen] of reachable){
  if(chosen.length&&sum<=extraCents&&(extraCents-sum)%500===0&&chosen.length>(selected?.length||0)){
   selected=chosen;selectedNeed=sum;
  }
 }
 if(!selected){
  // No clean per-line combination: put the whole extra on the biggest eligible medicine so the bill total still rounds cleanly.
  const fallback=bill.map(item=>({...item,adjustment:0}));
  fallback[eligible[0].index].adjustment=Number((extraCents/100).toFixed(2));
  return fallback;
 }
 const extraSteps=(extraCents-selectedNeed)/500;
 const adjusted=bill.map(item=>({...item,adjustment:0}));
 selected.forEach((entry,index)=>{
  const cents=needed(entry)+(index===0?extraSteps*500:0);
  adjusted[entry.index].adjustment=Number((cents/100).toFixed(2));
 });
 return adjusted;
}

let pendingBills=[];
function draftHasContent(){return bill.length>0||$("patientName").value.trim()||$("tokenNumber").value.trim()||Number($("discount").value)>0||isPackageBill();}
function makeActiveDraft(){bill=asArray(bill).filter(x=>x&&typeof x==="object");return {patientName:$("patientName").value.trim(),tokenNumber:$("tokenNumber").value.trim(),discount:Number($("discount").value)||0,isPackage:isPackageBill(),packageName:isPackageBill()?$("pkgName").value.trim():"",items:bill.map(x=>({...x})),roundingApplied,roundingBase,updatedAt:Date.now()};}
async function persistActiveDraft(){if(!localDB||editingBillId)return;const d=makeActiveDraft();if(draftHasContent())await localDB.put("meta",d,"activeBillDraft");else await localDB.delete("meta","activeBillDraft");}
async function loadPendingBills(){if(!localDB)return;pendingBills=asArray(await localDB.get("meta","pendingBills")).filter(item=>item&&typeof item==="object");renderPendingBills();}
async function persistPendingBills(){pendingBills=asArray(pendingBills).filter(item=>item&&typeof item==="object");if(localDB)await localDB.put("meta",pendingBills,"pendingBills");renderPendingBills();}
function renderPendingBills(){
 pendingBills=asArray(pendingBills).filter(item=>item&&typeof item==="object");const root=$("pendingBillsList"),count=$("pendingBillsCount");if(!root||!count)return;count.textContent=String(pendingBills.length);root.replaceChildren();
 if(!pendingBills.length){const p=document.createElement("p");p.className="pending-empty";p.textContent="No pending bills. Use Hold / Pending to keep a bill for later.";root.append(p);return;}
 pendingBills.slice().sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).forEach(d=>{
  const card=document.createElement("article");card.className="pending-bill-card";card.tabIndex=0;card.setAttribute("role","button");card.setAttribute("aria-label","Open pending bill for "+(d.patientName||"unnamed patient"));card.title="Tap to open this pending bill";
  const info=document.createElement("div");info.className="pending-bill-info";
  const name=document.createElement("b");name.textContent=d.patientName||"Unnamed patient";const meta=document.createElement("small");meta.textContent=(d.items?.length||0)+" items · "+new Date(d.updatedAt||Date.now()).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
  const total=asArray(d.items).filter(x=>x&&typeof x==="object").reduce((s,x)=>s+billItemTotal(x),0)-Math.max(0,Number(d.discount)||0);
  const amountWrap=document.createElement("div");amountWrap.className="pending-bill-amount";
  const amount=document.createElement("strong");amount.textContent=wholeMoney(Math.max(0,total));
  const del=document.createElement("button");del.type="button";del.className="pending-delete";del.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M9 6V4h6v2m3 0-1 14H7L6 6m4 4v7m4-7v7"/></svg>';del.title="Delete pending bill";del.setAttribute("aria-label","Remove pending bill for "+(d.patientName||"unnamed patient"));
  del.onclick=async e=>{e.stopPropagation();if(del.dataset.busy)return;del.dataset.busy="1";try{if(await confirmAction("Remove pending bill","Delete this temporarily held bill?","Delete",async()=>{pendingBills=pendingBills.filter(x=>x.id!==d.id);await persistPendingBills();},"Deleting…"))notify("Pending bill removed","info");}finally{delete del.dataset.busy;}};
  amountWrap.append(amount,del);info.append(name,meta);card.append(info,amountWrap);
  card.onclick=()=>resumePendingBill(d.id);
  card.onkeydown=e=>{if(e.target===card&&(e.key==="Enter"||e.key===" ")){e.preventDefault();resumePendingBill(d.id);}};
  root.append(card);
 });
}
async function holdCurrentBill(){
 if(!draftHasContent())return false;
 if(editingBillId){notify("Finish or cancel the saved bill edit before holding another bill","warning");return false;}
 if(!$("patientName").value.trim()){showBillValidation([{field:"patient",text:"Patient name is required before holding this bill"}]);notify("Enter patient name before holding this bill","warning");return false;}
 pendingBills.unshift({id:crypto.randomUUID(),...makeActiveDraft()});await persistPendingBills();bill=[];$("patientName").value="";$("tokenNumber").value="";$("discount").value="0";setDiscountEditor(false);setPackage(false);roundingApplied=0;roundingBase=null;await localDB.delete("meta","activeBillDraft");renderBill();$("billMessage").textContent="";$("billMessage").classList.remove("validation-alert");notify("Bill moved to Pending Bills","success");return true;
}
async function resumePendingBill(id){
 const d=pendingBills.find(x=>x.id===id);if(!d)return;
 if(draftHasContent()){const ok=await confirmAction("Hold current bill?","Your current bill has unsaved details. Hold it before opening this patient?","Hold & switch");if(!ok)return;const held=await holdCurrentBill();if(!held)return;}
 pendingBills=pendingBills.filter(x=>x.id!==id);await persistPendingBills();bill=asArray(d.items).filter(x=>x&&typeof x==="object").map(x=>({...x}));$("patientName").value=d.patientName||"";$("tokenNumber").value=d.tokenNumber||"";$("discount").value=String(d.discount||0);roundingApplied=Number(d.roundingApplied)||0;roundingBase=d.roundingBase??null;setDiscountEditor(Number(d.discount)>0);setPackage(d.isPackage===true,d.packageName);await localDB.delete("meta","activeBillDraft");$("billMessage").textContent="";$("billMessage").classList.remove("validation-alert");renderBill();notify("Pending bill opened","info");$("patientName").focus();
}

let quantityTouch=null,quantityTouchHeld=false,quantityHoldTimer=null,quantityRepeatTimer=null,quantityHoldItem=null,quantityHoldDelta=0,quantitySuppressClick=false,quantityDraftChanged=false;
function stopQuantityHold(){
 if(quantityHoldTimer){clearTimeout(quantityHoldTimer);quantityHoldTimer=null;}
 if(quantityRepeatTimer){clearInterval(quantityRepeatTimer);quantityRepeatTimer=null;}
 quantityHoldItem=null;quantityHoldDelta=0;quantityTouch=null;
}
function changeBillQuantity(item,delta){
 if(!bill.includes(item))return;
 item.qty=Math.max(1,Math.floor(Number(item.qty)||1)+delta);
 quantityDraftChanged=true;if(item.kind!=="custom")clearMedicineRounding();renderBill();
}
function startQuantityHold(event,item,delta){
 if(event.button!==undefined&&event.button!==0)return;
 if(event.pointerType&&event.pointerType!=="mouse"){
  // Touch: a quick tap changes by 1 (via click). Holding still for a moment repeats; moving the finger (scrolling) cancels.
  stopQuantityHold();quantityTouch={id:event.pointerId,x:event.clientX,y:event.clientY};
  quantityHoldTimer=setTimeout(()=>{
   quantityHoldTimer=null;if(!quantityTouch)return;
   try{document.documentElement.setPointerCapture(quantityTouch.id);}catch(e){}
   quantityTouchHeld=true;quantitySuppressClick=true;quantityHoldItem=item;quantityHoldDelta=delta;
   changeBillQuantity(item,delta);
   quantityRepeatTimer=setInterval(()=>changeBillQuantity(quantityHoldItem,quantityHoldDelta),90);
  },340);
  return;
 }
 event.preventDefault();
 stopQuantityHold();quantitySuppressClick=true;quantityHoldItem=item;quantityHoldDelta=delta;
 changeBillQuantity(item,delta);
 quantityHoldTimer=setTimeout(()=>{
  if(!quantityHoldItem)return;
  quantityRepeatTimer=setInterval(()=>changeBillQuantity(quantityHoldItem,quantityHoldDelta),90);
 },380);
}
function finishQuantityHold(){
 if(quantityTouchHeld){quantityTouchHeld=false;setTimeout(()=>{quantitySuppressClick=false;},60);}
 stopQuantityHold();
 if(quantityDraftChanged){quantityDraftChanged=false;persistActiveDraft().catch(console.warn);}
}
window.addEventListener("pointermove",e=>{if(quantityTouch&&quantityHoldTimer&&Math.hypot(e.clientX-quantityTouch.x,e.clientY-quantityTouch.y)>8){clearTimeout(quantityHoldTimer);quantityHoldTimer=null;quantityTouch=null;}},{passive:true});
window.addEventListener("pointerup",finishQuantityHold);
window.addEventListener("pointercancel",finishQuantityHold);
window.addEventListener("blur",finishQuantityHold);
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopQuantityHold();});

function renderBill(){
 const root=$("billItems");if(!root)return;bill=asArray(bill).filter(item=>item&&typeof item==="object");root.innerHTML="";
 if(bill.length){root.classList.remove("bill-items-error");if($("patientName").value.trim())$("billMessage").classList.remove("validation-alert");}
 if(!bill.length)root.innerHTML='<p class="muted">No items added yet.</p>';
 bill.forEach((it,i)=>{
  const custom=it.kind==="custom",fixed=custom&&it.isFixedCharge===true;
  const row=document.createElement("div");row.className="bill-row"+(custom?" custom-bill-row":"")+(fixed?" custom-fixed-row":"");
  const serial=document.createElement("span");serial.className="bill-item-serial";serial.textContent=String(i+1)+".";
  const name=document.createElement("span");name.className="bill-item-name";name.textContent=it.name;name.title=it.name;
  if(!custom&&Number(it.adjustment)>0){name.classList.add("rounding-adjusted");name.title="Rounding adjustment added to this medicine";}
  const unitLabel=document.createElement("small");unitLabel.className="bill-item-unit";unitLabel.textContent=fixed?"Fixed charge":(it.unit||"Piece");
  const nameWrap=document.createElement("span");nameWrap.className="bill-item-description";nameWrap.append(name,unitLabel);
  const controls=document.createElement("div");controls.className="qty-controls";
  if(fixed){controls.classList.add("custom-fixed-qty");controls.textContent="—";}
  else{
   const minus=document.createElement("button");minus.type="button";minus.className="qty-btn";minus.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>';minus.setAttribute("aria-label","Decrease quantity");minus.title="Hold to decrease continuously";minus.oncontextmenu=e=>e.preventDefault();minus.addEventListener("pointerdown",e=>startQuantityHold(e,it,-1));minus.onclick=e=>{if(quantitySuppressClick){quantitySuppressClick=false;return;}changeBillQuantity(it,-1);finishQuantityHold();};
   const qty=document.createElement("input");qty.type="number";qty.min="1";qty.step="1";qty.value=it.qty;qty.setAttribute("aria-label","Quantity");qty.onchange=()=>{it.qty=Math.max(1,Math.floor(Number(qty.value)||1));if(it.kind!=="custom")clearMedicineRounding();renderBill();persistActiveDraft().catch(console.warn);};qty.addEventListener("keydown",e=>{if(e.key!=="Enter")return;e.preventDefault();it.qty=Math.max(1,Math.floor(Number(qty.value)||1));if(it.kind!=="custom")clearMedicineRounding();const nextIndex=Math.min(i+1,bill.length-1);renderBill();persistActiveDraft().catch(console.warn);requestAnimationFrame(()=>{const next=$("billItems").querySelectorAll(".qty-controls input")[nextIndex];if(next){next.focus();next.select();}});});
   const plus=document.createElement("button");plus.type="button";plus.className="qty-btn";plus.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';plus.setAttribute("aria-label","Increase quantity");plus.title="Hold to increase continuously";plus.oncontextmenu=e=>e.preventDefault();plus.addEventListener("pointerdown",e=>startQuantityHold(e,it,1));plus.onclick=e=>{if(quantitySuppressClick){quantitySuppressClick=false;return;}changeBillQuantity(it,1);finishQuantityHold();};
   controls.append(minus,qty,plus);controls.classList.add("qty-controls-centered");
  }
  const price=document.createElement("b");price.className="bill-line-total";price.textContent=wholeMoney(billItemTotal(it));
  const del=document.createElement("button");del.type="button";del.className="remove-item";del.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>';del.title="Remove item";del.setAttribute("aria-label","Remove "+it.name);del.onclick=()=>{bill.splice(i,1);if(!custom)clearMedicineRounding();renderBill();persistActiveDraft().catch(console.warn);};
  row.append(serial,nameWrap,controls,price,del);root.append(row);
 });
 const sub=bill.reduce((sum,item)=>sum+Math.max(0,Number(item.qty)||0)*Math.max(0,Number(item.price)||0),0);
 const pkg=isPackageBill();
 const discount=pkg?sub:Math.min(sub,Math.max(0,Number($("discount").value)||0));
 const base=Math.max(0,sub-discount);roundingBase=base;
 const currentAdjustment=bill.reduce((sum,item)=>sum+(item.kind==="custom"?0:(Number(item.adjustment)||0)),0);
 const eligible=bill.some(item=>item.kind!=="custom"&&item.roundingAllowed);
 const suggestion=pkg||currentAdjustment>0?0:roundingSuggestion(base);
 $("subtotal").textContent=wholeMoney(sub);$("roundingAmount").textContent=suggestion>0?"+ "+money(suggestion):"";
 $("roundingApply").classList.toggle("hidden",!(suggestion>0));$("roundingApply").disabled=!(suggestion>0&&eligible);$("roundingApply").textContent="Apply";
 $("roundingAppliedLabel").textContent=currentAdjustment>0?"Medicine prices adjusted: + "+money(currentAdjustment):(suggestion>0&&!eligible?"Rounding available — select at least one medicine marked “Rounding Allowed” to apply.":"");
 $("finalTotal").textContent=wholeMoney(pkg?0:base+currentAdjustment);
 $("roundingApply").onclick=()=>{
  if(!eligible){$("billMessage").textContent="Select a medicine marked Rounding Allowed first.";return;}
  const adjusted=applyMedicineRounding(suggestion);
  if(!adjusted){$("billMessage").textContent="No suitable medicine combination can apply this rounding. Add or select another Rounding Allowed medicine.";notify("No suitable medicine combination for clean rounding","warning");return;}
  bill=adjusted;roundingApplied=suggestion;$("billMessage").textContent="Rounding applied to selected medicine prices for this bill only.";renderBill();persistActiveDraft().catch(console.warn);
 };
}

async function saveMedicine(e){
 e.preventDefault();if(medicineSaving)return;medicineSaving=true;
 const releaseMed=busyStart(e.submitter||document.querySelector('#medicineForm button[type="submit"]'),"Saving…");
 try{await saveMedicineInner(e);}finally{medicineSaving=false;releaseMed();}
}
async function saveMedicineInner(e){
 e.preventDefault();if(!medicineModeEnabled||!currentUser||!localDB)return;
 const id=$("medicineId").value||crypto.randomUUID(),old=medicines.find(m=>m.id===id),mode=old?$("medicineImageMode").value:"replace";
 let imageDraft=medicineImageDraft||"",file=$("medicineImage").files?.[0];
 if(file&&file.size>8*1024*1024){alert("Image must be 8 MB or smaller.");return;}
 if(file&&!imageDraft)imageDraft=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
 const unit=$("medicineUnit").value,price=Math.max(0,Number($("medicinePrice").value)||0);let packs=old?normalizeMedicine(old).packagings.slice():[];
 if(!old){if(imageDraft)packs=[{id:crypto.randomUUID(),name:"Current Packing",unit,price,image:imageDraft,createdAt:Date.now(),isCurrent:true,active:true}];}
 else if(mode==="new"){
  if(!imageDraft){notify("Upload an image for the new packing first.","warning");$("medicineImage").click();return;}
  const label=$("newPackingName").value.trim(),priceText=$("newPackingPrice").value.trim(),newUnit=$("newPackingUnit").value,newPrice=Number(priceText);
  if(!label){notify("Enter a name for the new packing.","warning");$("newPackingName").focus();return;}
  if(!priceText||!Number.isFinite(newPrice)||newPrice<0){notify("Enter a valid new packing price.","warning");$("newPackingPrice").focus();return;}
  const current=packs.find(p=>p.isCurrent),keepOld=$("keepOldPackingActive")?.checked===true;if(current){current.isCurrent=false;current.active=keepOld;}
  if(!current&&old.image)packs.unshift({id:crypto.randomUUID(),name:"Previous Packing",unit:old.unit,price:old.price,image:old.image,createdAt:Date.now(),isCurrent:false,active:keepOld});
  packs.push({id:crypto.randomUUID(),name:label,unit:newUnit,price:newPrice,image:imageDraft,createdAt:Date.now(),isCurrent:true,active:true});
 }else if(imageDraft){let current=packs.find(p=>p.isCurrent);if(!current){current={id:crypto.randomUUID(),name:"Current Packing",unit,price,image:"",createdAt:Date.now(),isCurrent:true,active:true};packs.push(current);}current.image=imageDraft;}
 const current=packs.find(p=>p.isCurrent);
 if(current&&mode!=="new"){current.price=price;current.unit=unit;}
 const m={id,name:$("medicineName").value.trim(),tags:[...new Set($("medicineTags").value.split(",").map(x=>x.trim()).filter(Boolean))],roundingAllowed:$("roundingAllowed").checked,unit:current?.unit||unit,price:current?Number(current.price)||0:price,image:current?.image||old?.image||"",packagings:packs,createdAt:Number(current?.createdAt)||Number(current?.updatedAt)||Date.now(),updatedAt:Date.now()};
 if(!m.name)return;medicines=medicines.filter(x=>x.id!==id).concat(m);await localDB.put("medicines",m);await queueChange(id,"set",m);
 renderMedicines($("medicineSearch").value);$("medicineForm").reset();$("medicineId").value="";resetMedicineImagePreview();$("medicineForm").querySelector('button[type="submit"]').textContent="Save medicine";closeAppModal();show("medicineForm",false);
 await reportQueuedWrite(id,"medicines",old?"Medicine updated":"Medicine saved");
}
function activePacks(m){const p=asArray(m?.packagings).filter(x=>x&&x.active!==false);return p;}
function renderMedicinePackagings(m){
 const root=$("medicinePackagings");if(!root)return;root.replaceChildren();const all=asArray(m?.packagings);
 if(!m||all.length<2){root.classList.add("hidden");return;}root.classList.remove("hidden");
 const inUse=all.filter(p=>p.active!==false).length;const heading=document.createElement("h4");heading.textContent="Packings · "+all.length+" saved, "+inUse+" in use";root.append(heading);
 const hint=document.createElement("small");hint.className="packing-list-hint";hint.textContent="In use = shown at billing. Finished = hidden from billing but kept saved. Main = the packing shown on the medicine card.";root.append(hint);
 const save=async(fn,msg)=>{const live=medicines.find(x=>x.id===m.id);if(!live)return;const next=normalizeMedicine(live);if(fn(next)===false)return;const c=next.packagings.find(p=>p.isCurrent);if(c){next.unit=c.unit;next.price=c.price;next.image=c.image||"";}await persistMedicinePackingChange(normalizeMedicine(next),msg);};
 all.slice().sort((a,b)=>(b.isCurrent-a.isCurrent)||((b.active!==false)-(a.active!==false))||(b.createdAt||0)-(a.createdAt||0)).forEach(pack=>{
  const on=pack.active!==false;
  const card=document.createElement("article");card.className="packing-history-card"+(on?" pack-on":" pack-off");const img=pack.image?document.createElement("img"):document.createElement("div");img.className="packing-history-image";
  if(pack.image){img.src=pack.image;img.alt=pack.name;img.loading="lazy";}else img.textContent="✚";
  const info=document.createElement("div");info.className="packing-history-info";const name=document.createElement("b");name.textContent=pack.name||"Packing";
  const chips=document.createElement("span");chips.className="pack-chips";const st=document.createElement("em");st.className="pack-chip "+(on?"on":"off");st.textContent=on?"In use":"Finished";chips.append(st);if(pack.isCurrent){const mn=document.createElement("em");mn.className="pack-chip ismain";mn.textContent="Main";chips.append(mn);}
  const meta=document.createElement("small");meta.textContent=(pack.unit||"Unit")+" · "+medicinePriceText(pack.price);
  const actions=document.createElement("div");actions.className="packing-history-actions";
  const tog=document.createElement("button");tog.type="button";tog.className="secondary";tog.textContent=on?"Mark finished":"Mark in use";
  tog.onclick=()=>save(next=>{const p=next.packagings.find(x=>x.id===pack.id);if(!p)return false;if(on){const other=next.packagings.find(x=>x.id!==pack.id&&x.active!==false);if(!other){notify("At least one packing must stay in use.","warning");return false;}p.active=false;if(p.isCurrent){p.isCurrent=false;other.isCurrent=true;}}else p.active=true;},on?"Packing marked finished. It will not show in billing.":"Packing is in use again.");
  actions.append(tog);
  if(on&&!pack.isCurrent){const mk=document.createElement("button");mk.type="button";mk.className="secondary";mk.textContent="Make main";mk.onclick=()=>save(next=>{next.packagings.forEach(p=>{p.isCurrent=p.id===pack.id;});},"Main packing changed.");actions.append(mk);}
  if(!pack.isCurrent){
   const pr=document.createElement("input");pr.type="number";pr.min="0";pr.step="1";pr.value=pack.price;pr.className="pack-price-input";pr.setAttribute("aria-label","Price for "+(pack.name||"packing"));
   pr.onchange=()=>{const v=Number(pr.value);if(!Number.isFinite(v)||v<0){pr.value=pack.price;return;}save(next=>{const p=next.packagings.find(x=>x.id===pack.id);if(!p)return false;p.price=v;},"Packing price updated.");};
   const pl=document.createElement("label");pl.className="pack-price";pl.append(document.createTextNode("Rs. "),pr);info.append(name,chips,meta,pl,actions);
   const del=document.createElement("button");del.type="button";del.className="tiny danger";del.textContent="Delete";
   del.onclick=async()=>{if(!await confirmAction("Delete saved packing","Delete this saved packing image and its saved price? This cannot be undone.","Delete packing"))return;save(next=>{next.packagings=next.packagings.filter(p=>p.id!==pack.id);if(!next.packagings.some(p=>p.active!==false)){notify("At least one packing must stay in use.","warning");return false;}},"Saved packing deleted.");};
   actions.append(del);
  }else info.append(name,chips,meta,actions);
  card.append(img,info);root.append(card);
 });
}
async function persistMedicinePackingChange(m,message){m.updatedAt=Date.now();medicines=medicines.map(x=>x.id===m.id?m:x);await localDB.put("medicines",m);await queueChange(m.id,"set",m);$("medicineUnit").value=m.unit;$("medicinePrice").value=m.price;if(m.image)showMedicineImagePreview(m.image);else resetMedicineImagePreview();renderMedicinePackagings(m);renderMedicines($("medicineSearch").value);await reportQueuedWrite(m.id,"medicines",message);}

function editMedicine(m){
 if(!medicineModeEnabled)return;
 m=normalizeMedicine(m);resetMedicineImagePreview();if(m.image)showMedicineImagePreview(m.image);$("medicineId").value=m.id;renderMedicinePackagings(m);$("medicineName").value=m.name;
 $("medicineUnit").value=m.unit;$("medicinePrice").value=m.price;
 $("medicineTags").value=(m.tags||[]).join(", ");$("roundingAllowed").checked=m.roundingAllowed===true;
 $("medicineForm").querySelector('button[type="submit"]').textContent="Update medicine";$("medicineImageMode").value="replace";$("newPackingName").value="";$("newPackingUnit").value=m.unit;$("newPackingPrice").value=m.price;showNewPackingFields();
 show("medicineForm",true);openAppModal($("medicineForm"),"Edit Medicine","","medicine");
}
async function removeMedicine(id){
 if(!medicineModeEnabled)return;
 if(!await confirmAction("Delete medicine","Are you sure you want to delete this medicine?","Delete medicine"))return;
 medicines=medicines.filter(m=>m.id!==id);await localDB.delete("medicines",id);
 await queueChange(id,"delete");renderMedicines($("medicineSearch").value);
 await reportQueuedWrite(id,"medicines","Medicine deleted");
}
function startCloudSync(user){
 if(unsubscribe)unsubscribe();
 const dbRef=localDB,ownerUid=user.uid;
 stock.start(ownerUid,dbRef).catch(e=>console.warn("stock start",e));
 sets.start(ownerUid,dbRef).catch(e=>console.warn("sets start",e));
 unsubscribe=onSnapshot(collection(db,"users",ownerUid,"medicines"),{includeMetadataChanges:true},async snap=>{
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const pending=await listPendingMeta(dbRef);
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const pendingIds=new Set(pending.filter(x=>(x.collectionName||"medicines")==="medicines").map(x=>x.targetId||x.id));
  const pendingMedicineDeletes=new Set(pending.filter(x=>(x.collectionName||"medicines")==="medicines"&&x.type==="delete").map(x=>x.targetId||x.id));
  const local=asArray(await dbRef.getAll("medicines")).filter(m=>m&&typeof m==="object");
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const cloud=snap.docs.map(d=>normalizeMedicine({...d.data(),id:d.id})).filter(m=>m&&m.id);
  const merged=new Map(cloud.map(m=>[m.id,m]));
  // Deletions made on another device: a medicine we already saw in the cloud (syncedMedicineIds)
  // that is now missing from a server-confirmed snapshot was deleted elsewhere.
  const synced=new Set(asArray(await dbRef.get("meta","syncedMedicineIds")));let syncedChanged=false;const removedElsewhere=new Set();
  if(!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites){
   const cloudIds=new Set(cloud.map(m=>m.id));
   for(const m of cloud)if(!synced.has(m.id)){synced.add(m.id);syncedChanged=true;}
   for(const m of local)if(synced.has(m.id)&&!cloudIds.has(m.id)&&!pendingIds.has(m.id))removedElsewhere.add(m.id);
   for(const id of removedElsewhere){synced.delete(id);syncedChanged=true;}
  }
  // Keep every local-only medicine. Pending local edits always win over cloud;
  // cloud wins only when there is no queued local change for that medicine.
  for(const m of local)if(!removedElsewhere.has(m.id)&&(pendingIds.has(m.id)||!merged.has(m.id)))merged.set(m.id,m);
  for(const id of pendingMedicineDeletes)merged.delete(id);
  medicines=[...merged.values()];
  // Never clear the IndexedDB store from a snapshot callback: imports and
  // offline-only records must survive while their queue is being processed.
  const tx=dbRef.transaction("medicines","readwrite");
  for(const m of cloud)if(!pendingIds.has(m.id))await tx.store.put(m);
  for(const id of removedElsewhere)await tx.store.delete(id);
  await tx.done;
  if(syncedChanged)await dbRef.put("meta",[...synced],"syncedMedicineIds");
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  renderMedicines($("medicineSearch").value);await flushQueue();
 },err=>console.warn("Firestore sync",err));
}
document.querySelectorAll(".password-toggle").forEach(button=>{button.onclick=()=>{const input=$(button.dataset.passwordTarget);if(!input)return;const reveal=input.type==="password";input.type=reveal?"text":"password";button.setAttribute("aria-label",reveal?"Hide password":"Show password");button.title=reveal?"Hide password":"Show password";button.classList.toggle("is-visible",reveal);};});
function setAuthLoading(buttonId,loading,label){const button=$(buttonId);if(!button)return;button.disabled=loading;button.classList.toggle("is-loading",loading);button.querySelector(".button-label").textContent=loading?label:button.dataset.defaultLabel;button.querySelector(".button-spinner").classList.toggle("hidden",!loading);}
$("loginSubmit").dataset.defaultLabel="Sign in";$("registerSubmit").dataset.defaultLabel="Create account";
$("loginForm").onsubmit=async e=>{e.preventDefault();setAuthLoading("loginSubmit",true,"Signing in…");$("loginMessage").textContent="";try{await signInWithEmailAndPassword(auth,$("email").value.trim(),$("password").value);}catch(err){$("loginMessage").textContent=authError(err);}finally{setAuthLoading("loginSubmit",false);}};
function authError(err){const messages={"auth/invalid-email":"Please enter a valid email address.","auth/user-not-found":"No account found with this email. Please register first.","auth/wrong-password":"Incorrect password. Try again.","auth/invalid-credential":"Email or password is incorrect.","auth/email-already-in-use":"This email is already registered. Please sign in.","auth/weak-password":"Password must be at least 6 characters.","auth/too-many-requests":"Too many attempts. Please try again later.","auth/network-request-failed":"Network error. Check your internet connection."};return messages[err.code]||err.message;}
$("showRegister").onclick=()=>{show("loginForm",false);show("registerForm",true);$("authHeading").textContent="Create account";$("authSubtitle").textContent="Register your pharmacy account";$("loginMessage").textContent="";$("registerMessage").textContent="";};
$("showLogin").onclick=()=>{show("registerForm",false);show("loginForm",true);$("authHeading").textContent="Friends Hospital Pharmacy";$("authSubtitle").textContent="Sign in to continue";$("loginMessage").textContent="";$("registerMessage").textContent="";};
$("registerForm").onsubmit=async e=>{e.preventDefault();const name=$("registerName").value.trim(),email=$("registerEmail").value.trim(),password=$("registerPassword").value,confirm=$("confirmPassword").value;if(password.length<6){$("registerMessage").textContent="Password must be at least 6 characters.";return;}if(password!==confirm){$("registerMessage").textContent="Passwords do not match.";return;}$("registerMessage").textContent="";setAuthLoading("registerSubmit",true,"Creating account…");try{const credential=await createUserWithEmailAndPassword(auth,email,password);if(name)await updateProfile(credential.user,{displayName:name});$("registerMessage").textContent="Account created successfully.";}catch(err){$("registerMessage").textContent=authError(err);}finally{setAuthLoading("registerSubmit",false);}};
$("forgotPassword").onclick=async()=>{const email=$("email").value.trim();if(!email){$("loginMessage").textContent="Enter your email address first, then select Forgot password.";return;}try{await sendPasswordResetEmail(auth,email);$("loginMessage").textContent="Password reset email sent. Check your inbox.";}catch(err){$("loginMessage").textContent=authError(err);}};
const stock=createStock({$,notify,openAppModal,closeAppModal,confirmAction,medicines:()=>medicines,editMode:()=>medicineModeEnabled,uid:()=>currentUser?.uid,localDB:()=>localDB,db,collection,doc,setDoc,onSnapshot,runTransaction,increment,query,where,queue:(id,type,data,coll)=>queueChange(id,type,data,coll),flush:()=>flushQueue()});
function addLinesToBill(lines,opts){
 bill=asArray(bill).filter(x=>x&&typeof x==="object");let n=0;
 for(const l of lines){
  if(l.kind==="medicine"){
   const ex=bill.find(x=>x.kind!=="custom"&&x.id===l.id&&(x.packId||"")===(l.packId||""));
   if(ex)ex.qty+=l.qty;else bill.push({id:l.id,...(l.packId?{packId:l.packId}:{}),name:l.name,unit:l.unit,qty:l.qty,price:l.price,roundingAllowed:l.roundingAllowed===true,adjustment:0});
  }else{
   const ex=bill.find(x=>x.kind==="custom"&&!x.isFixedCharge&&x.name===l.name&&x.unit===l.unit&&Number(x.price)===l.price);
   if(ex)ex.qty+=l.qty;else bill.push({id:crypto.randomUUID(),kind:"custom",name:l.name,unit:l.unit,qty:l.qty,price:l.price,isFixedCharge:false,roundingAllowed:false,adjustment:0});
  }
  n++;
 }
 clearMedicineRounding();
 if(opts&&opts.packageName!==undefined){$("discount").value="0";setDiscountEditor(false);setPackage(true,opts.packageName);}
 renderBill();persistActiveDraft().catch(console.warn);
 document.querySelector('.nav[data-page="billing"]')?.click();
 return n;
}
const sets=createSets({$,notify,openAppModal,closeAppModal,confirmAction,medicines:()=>medicines,editMode:()=>medicineModeEnabled,uid:()=>currentUser?.uid,localDB:()=>localDB,db,collection,onSnapshot,queue:(id,type,data,coll)=>queueChange(id,type,data,coll),flush:()=>flushQueue(),addLinesToBill});
onAuthStateChanged(auth,async user=>{const transition=++authTransition;currentUser=user;if(user){setupRecoveryAdmin(user);await openUserDB(user.uid);if(transition!==authTransition||!localDB||currentUser?.uid!==user.uid)return;const dbRef=localDB;try{await ensureAccountEpoch(user.uid,dbRef);if(transition!==authTransition||localDB!==dbRef)return;const savedEditPassword=await dbRef.get("meta","medicineEditPassword");medicineModeEnabled=false;medicineModeUntil=0;await dbRef.put("meta",false,"medicineModeEnabled").catch(()=>{});const editToggle=$("medicineEditMode");if(editToggle)editToggle.checked=medicineModeEnabled;show("loginView",false);show("appView",true);$("userLabel").textContent=user.displayName||user.email;$("settingsEmail").textContent=user.email;await loadLocal();savedBills=await dbRef.getAll("bills");await loadPendingBills();const activeDraft=await dbRef.get("meta","activeBillDraft");if(activeDraft){bill=asArray(activeDraft.items).filter(x=>x&&typeof x==="object").map(x=>({...x}));$("patientName").value=activeDraft.patientName||"";$("tokenNumber").value=activeDraft.tokenNumber||"";$("discount").value=String(activeDraft.discount||0);roundingApplied=Number(activeDraft.roundingApplied)||0;roundingBase=activeDraft.roundingBase??null;setDiscountEditor(Number(activeDraft.discount)>0);setPackage(activeDraft.isPackage===true,activeDraft.packageName);renderBill();}const activeRefund=await dbRef.get("meta","activeRefundDraft");if(activeRefund){refundDraftLoaded=false;await loadRefundDraft();}}catch(err){console.error("Account initialization blocked:",err);if(transition!==authTransition||localDB!==dbRef)return;const networkFailure=!navigator.onLine||["unavailable","deadline-exceeded","auth/network-request-failed"].includes(err?.code);syncBlocked=!networkFailure;show("loginView",false);show("appView",true);$("userLabel").textContent=user.displayName||user.email;$("settingsEmail").textContent=user.email;try{await loadLocal();savedBills=await dbRef.getAll("bills");await loadPendingBills();}catch(localErr){console.warn("Local-only startup failed:",localErr);}notify(networkFailure?"Local records opened offline; cloud version check will retry when internet returns.":"Local records opened, but cloud sync is paused until Firebase rules and account version setup are deployed: "+(err?.message||"check Firebase"),"warning",7000);status();return;}if(transition!==authTransition||localDB!==dbRef)return;if(unsubscribe)unsubscribe();if(navigator.onLine){startCloudSync(user);startBillingHistory();flushQueue().catch(err=>console.warn("Pending sync will retry:",err));}status();}else{setupRecoveryAdmin(null);show("loginView",true);show("appView",false);if(unsubscribe){unsubscribe();unsubscribe=null;}if(historyUnsubscribe){historyUnsubscribe();historyUnsubscribe=null;}stock.stop();sets.stop();if(localDB){localDB.close();localDB=null;}resetAccountMemory();accountEpoch="";syncBlocked=false;}});

$("deleteMedicinesBtn").onclick=()=>{
 if(!currentUser||!localDB)return;
 if(!medicineModeEnabled){notify("Pehle Settings mein Medicine Edit Mode ON karein, phir medicines delete karein.","warning",5200);return;}
 const dbRef=localDB,uid=currentUser.uid;
 const all=asArray(medicines).filter(m=>m&&m.id&&m.name).slice().sort((x,y)=>String(x.name).localeCompare(String(y.name)));
 if(!all.length){notify("There are no medicines to delete.","info");return;}
 const wrap=document.createElement("div");wrap.className="backup-medicine-picker";
 const intro=document.createElement("p");intro.className="muted small-text";intro.textContent="Tick the medicines to delete, or use Select all for every medicine shown. Bill history is not changed. This cannot be undone, so export a backup first if you are unsure.";
 const search=document.createElement("input");search.type="search";search.name="deleteMedicineSearch";search.setAttribute("aria-label","Search medicines");search.placeholder="Search medicines";search.className="backup-picker-search";
 const list=document.createElement("div");list.className="backup-picker-list";
 const checks=[];
 for(const m of all){const label=document.createElement("label");label.className="backup-picker-row";const input=document.createElement("input");input.type="checkbox";input.name="deleteMedicine";input.setAttribute("aria-label","Delete "+m.name);input.value=m.id;const name=document.createElement("span");name.textContent=m.name;label.append(input,name);list.append(label);checks.push({label,input,name});}
 const top=document.createElement("div");top.className="backup-picker-actions";
 const selectAll=document.createElement("button");selectAll.type="button";selectAll.className="secondary";selectAll.textContent="Select all";
 const selectNone=document.createElement("button");selectNone.type="button";selectNone.className="secondary";selectNone.textContent="Clear";
 top.append(selectAll,selectNone);
 const counter=document.createElement("p");counter.className="muted small-text";
 const phrase=document.createElement("input");phrase.name="deleteConfirm";phrase.setAttribute("aria-label","Type DELETE to confirm");phrase.placeholder="Type DELETE to confirm";phrase.autocomplete="off";
 const error=document.createElement("p");error.className="message";error.setAttribute("role","alert");
 const actions=document.createElement("div");actions.className="modal-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
 const submit=document.createElement("button");submit.type="button";submit.className="danger-button";
 actions.append(cancel,submit);
 const refresh=()=>{const n=checks.filter(x=>x.input.checked).length;counter.textContent=n+" of "+all.length+" selected";submit.disabled=!n||phrase.value.trim()!=="DELETE";submit.textContent=n?"Delete "+n+" medicine"+(n===1?"":"s"):"Delete selected";};
 search.oninput=()=>{const q=search.value.trim().toLowerCase();for(const item of checks)item.label.hidden=!item.name.textContent.toLowerCase().includes(q);};
 selectAll.onclick=()=>{checks.forEach(x=>{if(!x.label.hidden)x.input.checked=true;});refresh();};
 selectNone.onclick=()=>{checks.forEach(x=>x.input.checked=false);refresh();};
 list.addEventListener("change",refresh);phrase.addEventListener("input",refresh);
 cancel.onclick=()=>closeAppModal();
 submit.onclick=async()=>{
  const ids=checks.filter(x=>x.input.checked).map(x=>x.input.value);
  if(!ids.length||phrase.value.trim()!=="DELETE")return;
  if(!medicineModeEnabled||currentUser?.uid!==uid||localDB!==dbRef){error.textContent="Session changed. Close this window and try again.";return;}
  submit.disabled=true;cancel.disabled=true;submit.classList.add("is-busy");submit.textContent="Deleting…";error.textContent="";
  try{
   const idSet=new Set(ids);
   for(const id of ids){await dbRef.put("pending",{id:"medicines:"+id,targetId:id,collectionName:"medicines",type:"delete",data:null,queuedAt:Date.now(),revision:crypto.randomUUID()});await dbRef.delete("medicines",id);}
   medicines=medicines.filter(m=>!idSet.has(m.id));
   closeAppModal();renderMedicines($("medicineSearch")?.value||"");await updatePendingPanel();
   if(navigator.onLine){try{ignoreSyncBackoff=true;await flushQueue();}catch(err){console.warn("Delete sync:",err);}}
   const remaining=await listPendingMeta(dbRef);
   const waiting=remaining.filter(x=>(x.collectionName||"medicines")==="medicines"&&x.type==="delete"&&idSet.has(x.targetId||x.id)).length;
   notify(ids.length+" medicine"+(ids.length===1?"":"s")+" deleted"+(waiting?"; "+waiting+" still waiting to sync to Firebase.":" and synced to Firebase."),waiting?"warning":"success",6500);
  }catch(err){console.error("Bulk medicine delete failed:",err);error.textContent="Delete failed: "+(err?.message||"Unknown error");cancel.disabled=false;refresh();}
 };
 wrap.append(intro,search,top,list,counter,phrase,error,actions);refresh();
 openAppModal(wrap,"Delete medicines","Choose what to remove from this account.","content");
};
$("logoutBtn").onclick=async()=>{if(await confirmAction("Log out","Do you want to log out of this account?","Log out"))signOut(auth);};
$("addMedicineBtn").onclick=()=>openAddMedicine();
$("cancelMedicine").onclick=closeMedicineModal;$("medicineForm").onsubmit=saveMedicine;
$("medicineSearch").oninput=e=>{medicineVisibleCount=9;renderMedicines(e.target.value);};
$("loadMoreMedicines").onclick=()=>{const before=medicineVisibleCount;medicineVisibleCount+=9;renderMedicines($("medicineSearch").value);if(document.documentElement.dataset.input==="kbd"){const card=$("medicineList").querySelectorAll(".medicine-card")[before];const f=card&&card.querySelector("button");if(f)f.focus();}};
$("billSearch").oninput=e=>renderBillSearch(e.target.value);
document.addEventListener("keydown",e=>{
 const billing=$("billingPage"),search=$("billSearch");
 if(!billing||billing.classList.contains("hidden")||!search||!$("appModal").classList.contains("hidden"))return;
 if(e.key.length!==1||e.ctrlKey||e.metaKey||e.altKey)return;
 const target=e.target;
 if(target===search||target?.isContentEditable||target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement||target instanceof HTMLSelectElement)return;
 if(target instanceof HTMLButtonElement&&e.key===" ")return;
 e.preventDefault();
 search.focus();
 const start=search.selectionStart??search.value.length,end=search.selectionEnd??search.value.length;
 search.setRangeText(e.key,start,end,"end");
 search.dispatchEvent(new Event("input",{bubbles:true}));
});
$("billSearch").addEventListener("keydown",e=>{
 if(!["ArrowDown","ArrowUp","Enter"].includes(e.key))return;
 const options=[...$("billMedicineList").querySelectorAll(".bill-option")];
 if(!options.length)return;
 if(e.key==="ArrowDown"||e.key==="ArrowUp"){
  e.preventDefault();
  const step=e.key==="ArrowDown"?1:-1;
  billSearchActiveIndex=billSearchActiveIndex<0?(step>0?0:options.length-1):(billSearchActiveIndex+step+options.length)%options.length;
  options.forEach((row,index)=>{const active=index===billSearchActiveIndex;row.classList.toggle("keyboard-active",active);row.setAttribute("aria-selected",String(active));});
  options[billSearchActiveIndex].scrollIntoView({block:"nearest",behavior:"auto"});
 }else{
  e.preventDefault();
  const index=billSearchActiveIndex<0?0:billSearchActiveIndex;
  const add=options[index]?.querySelector(".add-bill");
  if(add)add.click();
 }
});
$("pkgOn").onchange=()=>{const on=$("pkgOn").checked;if(on){clearMedicineRounding();$("discount").value="0";setDiscountEditor(false);}setPackage(on,$("pkgName").value);if(on)$("pkgName").focus();renderBill();persistActiveDraft().catch(console.warn);};
$("pkgRemove").onclick=()=>{$("pkgOn").checked=false;$("pkgOn").onchange();};
$("pkgName").oninput=()=>persistActiveDraft().catch(console.warn);
$("discount").oninput=()=>{const field=$("discount"),sub=bill.reduce((sum,item)=>sum+Math.max(0,Number(item.qty)||0)*Math.max(0,Number(item.price)||0),0);if(field.value!==""&&Number(field.value)<0)field.value="0";else if(Number(field.value)>sub)field.value=String(sub);if(Number($("discount").value)>0)setDiscountEditor(true);clearMedicineRounding();renderBill();persistActiveDraft().catch(console.warn);};$("discountToggle").onclick=()=>{setDiscountEditor(true);const field=$("discount");field.focus();field.select();};$("patientName").addEventListener("input",()=>persistActiveDraft().catch(console.warn));$("tokenNumber").addEventListener("input",()=>persistActiveDraft().catch(console.warn));$("patientName").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("tokenNumber").focus();$("tokenNumber").select();}});$("tokenNumber").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();const first=$("billItems").querySelector(".qty-controls input");if(first){first.focus();first.select();}else $("billSearch").focus();}});$("holdBill").onclick=holdCurrentBill;

let refundReturns=[],refundPurchases=[],refundDraftLoaded=false,refundSaving=false,editingRefundId=null,editingRefundOriginal=null;
const refundLineTotal=line=>Math.max(0,Number(line.quantity)||0)*Math.max(0,Number(line.unitPrice)||0);
const refundTotals=()=>{
 const returned=refundReturns.reduce((sum,line)=>sum+refundLineTotal(line),0);
 const deduction=returned*.25,credit=returned-deduction;
 const purchases=refundPurchases.reduce((sum,line)=>sum+refundLineTotal(line),0);
 const net=purchases-credit;
 return {returned,deduction,credit,purchases,net,cashAmount:Math.abs(net),cashDirection:net>0?"collect":net<0?"refund":"settled"};
};
const refundMoney=value=>"Rs. "+Math.round(Number(value)||0).toLocaleString("en-PK");
async function persistRefundDraft(){
 if(!localDB||editingRefundId)return;
 const draft={patientName:$("refundPatientName").value.trim(),tokenNumber:$("refundTokenNumber").value.trim(),returns:refundReturns.map(x=>({...x})),purchases:refundPurchases.map(x=>({...x})),updatedAt:Date.now()};
 if(draft.patientName||draft.tokenNumber||draft.returns.length||draft.purchases.length)await localDB.put("meta",draft,"activeRefundDraft");
 else await localDB.delete("meta","activeRefundDraft");
}
async function loadRefundDraftAgain(){refundDraftLoaded=false;await loadRefundDraft();}
async function loadRefundDraft(){
 if(refundDraftLoaded||!localDB||editingRefundId)return;
 const draft=await localDB.get("meta","activeRefundDraft");
 if(draft){
  $("refundPatientName").value=draft.patientName||"";
  $("refundTokenNumber").value=draft.tokenNumber||"";
  refundReturns=asArray(draft.returns).map(x=>({...x}));
  refundPurchases=asArray(draft.purchases).map(x=>({...x}));
 }
 refundDraftLoaded=true;renderRefundWorkspace();
}
function afterRefundAdd(target){
 renderRefundWorkspace();persistRefundDraft().catch(console.warn);
 const id=target===refundReturns?"refundReturnSearch":"refundNewSearch";
 setTimeout(()=>{if($("appModal").classList.contains("hidden")){$(id)?.focus();}},80);
}
function addRefundMedicine(target,med0){
 choosePacking(med0,target===refundReturns?"Returned medicine":"New medicine",v=>addRefundMedicineQty(target,v));
}
function addRefundMedicineQty(target,medicine){
 const box=document.createElement("div");box.className="quantity-prompt";
 const label=document.createElement("label");label.textContent="Quantity";
 const input=document.createElement("input");input.type="number";input.min="1";input.step="1";input.value="1";input.inputMode="numeric";input.className="quantity-prompt-input";
 const actions=document.createElement("div");actions.className="modal-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
 const add=document.createElement("button");add.type="button";add.className="primary";add.textContent="Add";
 actions.append(cancel,add);box.append(label,input,actions);
 openAppModal(box,target===refundReturns?"Returned medicine":"New medicine",(medicine.displayName||medicine.name)+" · "+medicinePriceText(medicine.price),"quantity");
 cancel.onclick=()=>closeAppModal();
 add.onclick=()=>{
  const qty=Math.floor(Number(input.value));if(!Number.isFinite(qty)||qty<1){input.focus();return;}
  const existing=target.find(x=>x.medicineId===medicine.id&&x.kind!=="custom"&&(x.packId||"")===(medicine.packId||""));
  if(existing)existing.quantity+=qty;
  else target.push({id:crypto.randomUUID(),medicineId:medicine.id,...(medicine.packId?{packId:medicine.packId}:{}),kind:"medicine",name:medicine.displayName||medicine.name,unit:medicine.unit||"Tablet",quantity:qty,unitPrice:Math.max(0,Number(medicine.price)||0)});
  closeAppModal();afterRefundAdd(target);
 };
 input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();add.click();}});
 setTimeout(()=>{input.focus();input.select();},0);
}
function addRefundCustom(target){
 const form=document.createElement("form");form.className="custom-item-form";
 const mk=(text,input)=>{const l=document.createElement("label");l.className="custom-item-field";l.textContent=text;l.append(input);return l;};
 const name=document.createElement("input");name.placeholder="Item name";name.required=true;
 const qty=document.createElement("input");qty.type="number";qty.min="1";qty.step="1";qty.value="1";qty.inputMode="numeric";
 const price=document.createElement("input");price.type="number";price.min="0";price.step="any";price.placeholder="Rs. 250";price.inputMode="decimal";
 const actions=document.createElement("div");actions.className="modal-actions custom-item-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
 const add=document.createElement("button");add.type="submit";add.className="primary";add.textContent="Add item";
 actions.append(cancel,add);form.append(mk("Name",name),mk("Quantity",qty),mk("Price per unit",price),actions);
 cancel.onclick=()=>closeAppModal();
 form.addEventListener("submit",e=>{
  e.preventDefault();const n=name.value.trim(),q=Math.floor(Number(qty.value)),pr=Number(price.value);
  if(!n){name.focus();return;}if(!(q>=1)){qty.focus();return;}if(!Number.isFinite(pr)||pr<=0){price.focus();return;}
  target.push({id:crypto.randomUUID(),medicineId:"",kind:"custom",name:n,unit:"Custom",quantity:q,unitPrice:pr});
  closeAppModal();afterRefundAdd(target);
 });
 openAppModal(form,target===refundReturns?"Custom returned item":"Custom new item","","custom-item");
 setTimeout(()=>name.focus(),0);
}
function renderRefundSearch(kind,query=""){
 const root=$(kind==="return"?"refundReturnResults":"refundNewResults");root.replaceChildren();
 const q=String(query||"").trim();refundSearchActiveIndex[kind]=-1;if(!q)return;
 const matches=medicines.filter(m=>medicineMatches(m,q)).sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),undefined,{sensitivity:"base",numeric:true})).slice(0,8);
 if(!matches.length){const empty=document.createElement("p");empty.className="refund-search-empty";empty.textContent="No matching medicine found.";root.append(empty);return;}
 matches.forEach(m=>{
  const button=document.createElement("button");button.type="button";button.className="refund-search-option";button.setAttribute("role","option");button.setAttribute("aria-selected","false");
  const thumb=m.image?document.createElement("img"):document.createElement("i");thumb.className="refund-opt-thumb";
  if(m.image){thumb.src=m.image;thumb.alt="";thumb.loading="lazy";}else thumb.textContent="✚";
  const text=document.createElement("div");text.className="refund-opt-text";const name=document.createElement("strong");name.textContent=m.name;const unit=document.createElement("small");unit.textContent=m.unit||"Tablet";text.append(name,unit);
  const price=document.createElement("em");price.textContent=medicinePriceText(m.price);
  button.append(thumb,text,price);
  const position=root.children.length;
  button.onmouseenter=()=>{refundSearchActiveIndex[kind]=position;[...root.querySelectorAll(".refund-search-option")].forEach((row,i)=>{row.classList.toggle("keyboard-active",i===position);row.setAttribute("aria-selected",String(i===position));});};
  button.onclick=()=>{addRefundMedicine(kind==="return"?refundReturns:refundPurchases,m);$(kind==="return"?"refundReturnSearch":"refundNewSearch").value="";root.replaceChildren();refundSearchActiveIndex[kind]=-1;};
  root.append(button);
 });
}
function renderRefundLines(kind){
 const isReturn=kind==="return",items=isReturn?refundReturns:refundPurchases,root=$(isReturn?"refundReturnLines":"refundNewLines");root.replaceChildren();
 if(!items.length){const p=document.createElement("p");p.className="refund-empty";p.textContent=isReturn?"No returned medicines added yet. Search above to add one.":"No new medicines added. Leave empty for a refund only.";root.append(p);return;}
 items.forEach((line,index)=>{
  const row=document.createElement("div");row.className="refund-line";
  const description=document.createElement("div");description.className="refund-line-description";
  const name=document.createElement("b");name.textContent=line.name;const unit=document.createElement("small");unit.textContent=line.unit;description.append(name,unit);
  const total=document.createElement("strong");total.className="refund-line-total";total.textContent=refundMoney(refundLineTotal(line));
  const field=(caption,node)=>{const w=document.createElement("label");w.className="refund-field";const c=document.createElement("small");c.textContent=caption;w.append(c,node);return w;};
  const qty=document.createElement("input");qty.type="number";qty.min="1";qty.step="1";qty.inputMode="numeric";qty.value=String(line.quantity);qty.className="refund-qty";qty.setAttribute("aria-label","Quantity for "+line.name);
  qty.addEventListener("focus",()=>qty.select());
  qty.oninput=()=>{const v=Math.floor(Number(qty.value));if(v>=1){line.quantity=v;total.textContent=refundMoney(refundLineTotal(line));renderRefundSummary();persistRefundDraft().catch(console.warn);}};
  qty.onchange=()=>{line.quantity=Math.max(1,Math.floor(Number(qty.value)||1));qty.value=String(line.quantity);total.textContent=refundMoney(refundLineTotal(line));renderRefundSummary();persistRefundDraft().catch(console.warn);};
  const price=document.createElement("input");price.type="number";price.min="0";price.step="1";price.inputMode="decimal";price.value=String(line.unitPrice);price.className="refund-price";price.readOnly=!isReturn&&line.kind!=="custom";price.title=isReturn?"Confirm the price originally paid for this returned medicine":"Current medicine price";price.setAttribute("aria-label","Unit price for "+line.name);
  if(isReturn||line.kind==="custom"){price.addEventListener("focus",()=>price.select());price.oninput=()=>{line.unitPrice=Math.max(0,Number(price.value)||0);total.textContent=refundMoney(refundLineTotal(line));renderRefundSummary();persistRefundDraft().catch(console.warn);};}
  const remove=document.createElement("button");remove.type="button";remove.className="refund-remove";remove.textContent="×";remove.setAttribute("aria-label","Remove "+line.name);remove.onclick=()=>{items.splice(index,1);renderRefundWorkspace();persistRefundDraft().catch(console.warn);};
  const fields=document.createElement("div");fields.className="refund-fields refund-line-pricing";
  fields.append(field("Qty",qty),field(isReturn?"Price paid":"Price",price),field("Total",total));
  row.append(description,fields,remove);root.append(row);
 });
}
function renderRefundWorkspace(){
 if(!$("refundReturnLines"))return;
 renderRefundLines("return");renderRefundLines("new");renderRefundSummary();
}
function renderRefundSummary(){
 if(!$("refundNetAmount"))return;
 const t=refundTotals();
 $("refundReturnTotal").textContent=refundMoney(t.returned);$("refundNewTotal").textContent=refundMoney(t.purchases);
 $("refundSubtotal").textContent=refundMoney(t.returned);$("refundDeduction").textContent="− "+refundMoney(t.deduction);$("refundCredit").textContent=refundMoney(t.credit);$("refundPurchaseTotal").textContent=refundMoney(t.purchases);
 $("refundNetLabel").textContent=t.cashDirection==="collect"?"Patient gives you":t.cashDirection==="refund"?"You give the patient":"No cash to exchange";
 $("refundNetHint").textContent=t.cashDirection==="collect"?"Take cash from patient":t.cashDirection==="refund"?"Give cash to patient":"All settled";
 $("refundNetAmount").textContent=refundMoney(t.cashAmount);
 $("refundNetAmount").classList.toggle("refund-pay",t.cashDirection==="collect");
 $("refundNetAmount").classList.toggle("refund-cashout",t.cashDirection==="refund");
  $("saveRefund").disabled=refundSaving;$("saveRefund").classList.toggle("is-busy",refundSaving);$("saveRefund").textContent=refundSaving?(editingRefundId?"Updating…":"Saving…"):editingRefundId?"Update transaction":"Save transaction";$("clearRefund").textContent=editingRefundId?"Cancel edit":"Clear";
}
async function nextRefundNumber(){
 const current=Number(await localDB.get("meta","refundCounter"))||0,next=current+1;
 await localDB.put("meta",next,"refundCounter");return "R-"+String(next).padStart(6,"0");
}
async function saveRefundTransaction(){
 if(refundSaving)return;
 if(!$("refundPatientName").value.trim()){const f=$("refundPatientName");f.focus();f.classList.remove("field-attention");void f.offsetWidth;f.classList.add("field-attention");setTimeout(()=>f.classList.remove("field-attention"),2200);return;}
 if(!refundReturns.length){$("refundReturnSearch").focus();notify("Add at least one returned medicine","warning");return;}
 const totals=refundTotals();refundSaving=true;renderRefundWorkspace();$("refundMessage").textContent="Saving transaction…";
 try{
  const orig=editingRefundOriginal,now=orig?new Date(orig.createdAtMillis||Date.now()):new Date(),id=orig?orig.id:crypto.randomUUID(),receiptNumber=orig?orig.receiptNumber:await nextRefundNumber();
  const toSnapshot=lines=>lines.map((line,index)=>({kind:line.kind==="custom"?"custom":"medicine",medicineId:line.medicineId||"",name:line.name,unit:line.unit,quantity:Number(line.quantity),unitPrice:Number(line.unitPrice),lineTotal:refundLineTotal(line),itemNumber:index+1}));
  const transaction={id,receiptNumber,transactionType:"refund",transactionKind:!refundPurchases.length?"refund-only":totals.cashDirection==="settled"?"exchange-settled":totals.cashDirection==="collect"?"purchase-with-refund-credit":"exchange-with-cash-refund",patientName:$("refundPatientName").value.trim(),age:$("refundTokenNumber").value.trim(),...(editingRefundOriginal?.tokenNumber?{tokenNumber:editingRefundOriginal.tokenNumber}:{}),refundItems:toSnapshot(refundReturns),newItems:toSnapshot(refundPurchases),returnedSubtotal:totals.returned,deductionRate:.25,deductionAmount:totals.deduction,refundCredit:totals.credit,newSubtotal:totals.purchases,netAmount:totals.net,cashDirection:totals.cashDirection,cashAmount:totals.cashAmount,finalTotal:totals.net,createdAt:now.toISOString(),createdAtMillis:now.getTime(),ownerUid:currentUser.uid};
  transaction.stockApplied=stock.refundEffect(transaction);
  await localDB.put("bills",transaction);await queueChange(id,"set",transaction,"bills");await stock.applyBillChange(id,orig?orig.stockApplied:null,transaction.stockApplied,"Refund "+receiptNumber+(orig?" edited":"")).catch(e=>console.warn("stock update",e));
  savedBills=[transaction,...savedBills.filter(x=>x.id!==id)].sort((x,y)=>(y.createdAtMillis||0)-(x.createdAtMillis||0));renderBillingHistory();
  refundReturns=[];refundPurchases=[];$("refundPatientName").value="";$("refundTokenNumber").value="";$("refundMessage").textContent="";editingRefundId=null;editingRefundOriginal=null;
  await localDB.delete("meta","activeRefundDraft");renderRefundWorkspace();
  if(navigator.onLine){try{await flushQueue();const stillPending=(await listPendingMeta(localDB)).some(job=>(job.collectionName||"medicines")==="bills"&&(job.targetId||job.id)===id);notify(stillPending?"Refund saved locally; Firebase sync is still pending · "+receiptNumber:"Refund synced successfully · "+receiptNumber,stillPending?"warning":"success",4200);}catch(syncErr){console.warn("Refund sync pending:",syncErr);notify("Refund saved locally; cloud sync will retry when available","warning",4200);}}
  else notify("Refund saved on this device; waiting for internet to sync","info",4200);
  showReceipt(transaction);
 }catch(error){console.error("Refund transaction failed:",error);$("refundMessage").textContent="Could not save: "+(error?.message||"Please try again");notify("Transaction could not be saved","error",4200);}
 finally{refundSaving=false;renderRefundWorkspace();}
}
function beginRefundEdit(item){
 if(!billEditAllowed(item)){alert("This transaction is locked after 1 hour.");return;}
 editingRefundId=item.id;editingRefundOriginal=item;
 $("refundPatientName").value=item.patientName||"";$("refundTokenNumber").value=item.age||"";
 const conv=l=>({id:crypto.randomUUID(),medicineId:l.medicineId||"",kind:l.kind==="custom"?"custom":"medicine",name:l.name,unit:l.unit||"Tablet",quantity:Number(l.quantity)||1,unitPrice:Number(l.unitPrice)||0});
 refundReturns=asArray(item.refundItems).map(conv);refundPurchases=asArray(item.newItems).map(conv);
 $("refundMessage").textContent="";document.querySelector('.nav[data-page="refund"]').click();renderRefundWorkspace();
}
function clearRefundWorkspace(){
 if(editingRefundId){editingRefundId=null;editingRefundOriginal=null;refundReturns=[];refundPurchases=[];$("refundPatientName").value="";$("refundTokenNumber").value="";$("refundMessage").textContent="";loadRefundDraftAgain();return;}
 if(!refundReturns.length&&!refundPurchases.length&&!$("refundPatientName").value.trim()&&!$("refundTokenNumber").value.trim())return;
 confirmAction("Clear refund workspace","Remove all returned and new medicines from this unsaved transaction?","Clear all").then(async ok=>{
  if(!ok)return;refundReturns=[];refundPurchases=[];$("refundPatientName").value="";$("refundTokenNumber").value="";$("refundReturnSearch").value="";$("refundNewSearch").value="";$("refundReturnResults").replaceChildren();$("refundNewResults").replaceChildren();await localDB.delete("meta","activeRefundDraft");renderRefundWorkspace();
 });
}
const closeRefundResults=()=>{$("refundReturnResults").replaceChildren();$("refundNewResults").replaceChildren();};
document.addEventListener("pointerdown",e=>{if(!e.target.closest?.(".refund-search-box"))closeRefundResults();});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeRefundResults();});
$("refundReturnSearch").addEventListener("focus",e=>{if(e.target.value.trim())renderRefundSearch("return",e.target.value);});
$("refundNewSearch").addEventListener("focus",e=>{if(e.target.value.trim())renderRefundSearch("new",e.target.value);});
$("refundReturnSearch").oninput=e=>renderRefundSearch("return",e.target.value);
$("refundNewSearch").oninput=e=>renderRefundSearch("new",e.target.value);
[["return","refundReturnSearch","refundReturnResults"],["new","refundNewSearch","refundNewResults"]].forEach(([kind,inputId,listId])=>{
 $(inputId).addEventListener("keydown",e=>{
  if(!["ArrowDown","ArrowUp","Enter"].includes(e.key))return;
  const options=[...$(listId).querySelectorAll(".refund-search-option")];if(!options.length)return;
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){
   e.preventDefault();const step=e.key==="ArrowDown"?1:-1;
   refundSearchActiveIndex[kind]=refundSearchActiveIndex[kind]<0?(step>0?0:options.length-1):(refundSearchActiveIndex[kind]+step+options.length)%options.length;
   options.forEach((row,index)=>{const active=index===refundSearchActiveIndex[kind];row.classList.toggle("keyboard-active",active);row.setAttribute("aria-selected",String(active));});
   options[refundSearchActiveIndex[kind]].scrollIntoView({block:"nearest",behavior:"auto"});
  }else{e.preventDefault();options[refundSearchActiveIndex[kind]<0?0:refundSearchActiveIndex[kind]]?.click();}
 });
});
["refundPatientName","refundTokenNumber"].forEach(id=>$(id).addEventListener("input",()=>{renderRefundWorkspace();persistRefundDraft().catch(console.warn);}));
document.querySelectorAll(".refund-custom-btn").forEach(b=>b.onclick=()=>addRefundCustom(b.dataset.kind==="return"?refundReturns:refundPurchases));
$("saveRefund").onclick=saveRefundTransaction;$("clearRefund").onclick=clearRefundWorkspace;

$("settingsGear")?.addEventListener("click",()=>document.querySelector('.nav[data-page="settings"]').click());
document.querySelectorAll(".nav[data-page]").forEach(b=>b.onclick=()=>{document.querySelectorAll(".nav[data-page]").forEach(x=>x.classList.toggle("active",x===b));$("settingsGear")?.classList.toggle("active",b.dataset.page==="settings");["medicines","billing","sets","history","refund","stock","settings"].forEach(p=>show(p+"Page",p===b.dataset.page));$("pageTitle").textContent=(b.querySelector(".nav-label")?.textContent||b.textContent).trim();if(b.dataset.page==="billing")renderBillSearch();if(b.dataset.page==="history"&&(!historyUnsubscribe||historyOwnerUid!==currentUser?.uid))startBillingHistory();if(b.dataset.page==="refund")loadRefundDraft().catch(console.warn);if(b.dataset.page==="stock")stock.refresh();if(b.dataset.page==="sets")sets.render();});
function showBillValidation(errors){
  const patient=$("patientName"),items=$("billItems"),message=$("billMessage");
  const needsPatient=errors.some(x=>x.field==="patient");
  patient.classList.toggle("field-error",needsPatient);
  items.classList.remove("bill-items-error");
  message.classList.remove("validation-alert");
  message.textContent="";
  if(needsPatient){patient.scrollIntoView({behavior:"smooth",block:"center"});patient.focus({preventScroll:true});}
 }
$("patientName").addEventListener("input",()=>{
 if($("patientName").value.trim())$("patientName").classList.remove("field-error");
 if(!$("patientName").classList.contains("field-error")&&!$("billItems").classList.contains("bill-items-error"))$("billMessage").classList.remove("validation-alert");
});
async function buildBillSnapshot(){
 bill=asArray(bill).filter(item=>item&&typeof item==="object");savedBills=asArray(savedBills).filter(item=>item&&typeof item==="object");
 const patientName=$("patientName").value.trim();
 const errors=[];
 if(!patientName)errors.push({field:"patient",text:"Add patient name"});
 if(!bill.length)errors.push({field:"items",text:"Add an item"});
 if(errors.length){showBillValidation(errors);notify(errors.map(x=>x.text).join(" · "),"warning");return null;}
 showBillValidation([]);
 const subtotal=bill.reduce((sum,item)=>sum+Math.max(0,Number(item.qty)||0)*Math.max(0,Number(item.price)||0),0);
 const pkg=isPackageBill();
 const discount=pkg?subtotal:Math.min(subtotal,Math.max(0,Number($("discount").value)||0));
 const rounding=pkg?0:bill.reduce((sum,item)=>sum+(item.kind==="custom"?0:(Number(item.adjustment)||0)),0);
 const finalTotal=pkg?0:Math.max(0,subtotal-discount)+rounding;
 const adjustedItems=bill.map(item=>{const quantity=Math.max(1,Number(item.qty)||1),lineTotal=billItemTotal(item);return {kind:item.kind==="custom"?"custom":"medicine",...(item.kind==="custom"?{}:{medicineId:item.id,...(item.packId?{packingId:item.packId}:{})}),name:item.name,unit:item.unit||"",quantity,unitPrice:Number(item.price)||0,originalUnitPrice:Number(item.price)||0,isFixedCharge:item.kind==="custom"&&item.isFixedCharge===true,lineAdjustment:item.kind==="custom"?0:(Number(item.adjustment)||0),roundingAllowed:item.kind!=="custom"&&item.roundingAllowed===true,lineTotal};});
 const now=new Date();
 const previous=editingBillId?savedBills.find(x=>x.id===editingBillId):null;
 const receiptNumber=previous?.receiptNumber||await nextBillNumber();
 return {id:editingBillId||crypto.randomUUID(),receiptNumber,patientName,age:$("tokenNumber").value.trim()||"",...(previous?.tokenNumber?{tokenNumber:previous.tokenNumber}:{}),items:adjustedItems.map((item,index)=>({...item,itemNumber:index+1})),subtotal,discount,rounding,finalTotal,...(pkg?{isPackage:true,packageName:$("pkgName").value.trim()||"Package"}:{}),stockApplied:stock.billEffect(adjustedItems),createdAt:previous?.createdAt||now.toISOString(),createdAtMillis:previous?.createdAtMillis||now.getTime(),ownerUid:currentUser.uid};
}
let billSaving=false,medicineSaving=false,deletingBillId="";
async function saveCurrentBill({printAfter=false}={}){
 if(!currentUser){$("billMessage").textContent="Please sign in again.";return;}
 if(billSaving)return;billSaving=true;
 const releaseBill=busyStart(printAfter?$("printBill"):$("saveBill"),editingBillId?"Updating…":"Saving…");$("saveBill").disabled=true;$("printBill").disabled=true;$("billMessage").classList.remove("validation-alert");$("billMessage").textContent="Saving bill…";
 try{
  const snapshot=await buildBillSnapshot();if(!snapshot)return;
  if(editingBillId&&!billEditAllowed({createdAtMillis:editingBillCreatedAt}))throw new Error("The 1-hour edit period has expired.");
  const prevApplied=savedBills.find(x=>x.id===snapshot.id)?.stockApplied||null;
  await localDB.put("bills",snapshot);await queueChange(snapshot.id,"set",snapshot,"bills");
  await stock.applyBillChange(snapshot.id,prevApplied,snapshot.stockApplied,"Bill "+snapshot.receiptNumber).catch(e=>console.warn("stock update",e));
  savedBills=[snapshot,...savedBills.filter(x=>x.id!==snapshot.id)].sort((a,b)=>(b.createdAtMillis||0)-(a.createdAtMillis||0));renderBillingHistory();
  const wasEditing=!!editingBillId;editingBillId=null;editingBillCreatedAt=0;$("saveBill").textContent="Save";$("printBill").textContent="Save & Print";if(wasEditing){$("cancelBillEdit")?.remove();setTimeout(()=>document.querySelector('.nav[data-page="history"]')?.click(),600);}
  $("billMessage").textContent="";
  if(navigator.onLine)flushQueue().then(async()=>{const stillPending=(await listPendingMeta(localDB)).some(job=>(job.collectionName||"medicines")==="bills"&&(job.targetId||job.id)===snapshot.id);if(stillPending)notify("Bill saved on this device; Firebase sync is still pending · "+snapshot.receiptNumber,"warning",4200);else notify("Bill synced successfully · "+snapshot.receiptNumber,"success",2600);}).catch(err=>{console.warn("Bill sync pending:",err);notify("Bill saved on this device; sync will retry when online","warning",4200);});
  else notify("Bill saved on this device; waiting for internet to sync","info",3600);
  bill=[];$("patientName").value="";$("tokenNumber").value="";$("discount").value="0";setDiscountEditor(false);setPackage(false);roundingApplied=0;roundingBase=null;await localDB.delete("meta","activeBillDraft");renderBill();notify((wasEditing?"Bill updated: ":"Bill saved: ")+snapshot.receiptNumber,"success");if(document.documentElement.dataset.input==="kbd"&&!wasEditing)setTimeout(()=>$("billSearch")?.focus(),80);
  if(printAfter){showReceipt(snapshot);printReceipt();notify("Receipt ready to print: "+snapshot.receiptNumber,"success");}
 }catch(err){console.error("Save bill failed:",err);$("billMessage").classList.remove("validation-alert");$("billMessage").textContent="Bill could not be saved: "+(err?.message||"Unknown error");notify("Bill could not be saved: "+(err?.message||"Please try again"),"error",5200);}
 finally{billSaving=false;releaseBill();$("saveBill").disabled=false;$("printBill").disabled=false;}
}
$("saveBill").onclick=()=>saveCurrentBill();
$("printBill").onclick=()=>saveCurrentBill({printAfter:true});
function setHistoryLoading(loading){const root=$("billingHistoryList");if(!root)return;root.classList.toggle("history-loading-content",loading);let overlay=$("historyLoadingOverlay");if(loading){if(!overlay){overlay=document.createElement("div");overlay.id="historyLoadingOverlay";overlay.className="history-loading-overlay";overlay.innerHTML='<div class="history-loading-card"><span class="history-spinner"></span><b>Loading billing history…</b></div>';root.parentElement?.append(overlay);}}else if(overlay)overlay.remove();}
function startBillingHistory(){
 if(!currentUser)return;historyVisibleCount=9;if(historyObserver){historyObserver.disconnect();historyObserver=null;}
 if(historyUnsubscribe)historyUnsubscribe();
 setHistoryLoading(true);
 if(!navigator.onLine){localDB.getAll("bills").then(items=>{savedBills=items.sort((a,b)=>(b.createdAtMillis||0)-(a.createdAtMillis||0));renderBillingHistory();setHistoryLoading(false);}).catch(err=>{console.warn(err);setHistoryLoading(false);});return;}
 const ownerUid=currentUser.uid,dbRef=localDB;historyOwnerUid=ownerUid;
 historyUnsubscribe=onSnapshot(collection(db,"users",ownerUid,"bills"),async snap=>{
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const pending=await listPendingMeta(dbRef);
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const billJobs=pending.filter(x=>x.collectionName==="bills"),pendingIds=new Set(billJobs.map(x=>x.targetId||x.id)),pendingDeletes=new Set(billJobs.filter(x=>x.type==="delete").map(x=>x.targetId||x.id));
  const cloud=snap.docs.map(d=>d.data()).filter(x=>x&&x.id&&!pendingDeletes.has(x.id));
  for(const item of cloud)if(!pendingIds.has(item.id))await dbRef.put("bills",item);
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  const local=asArray(await dbRef.getAll("bills")).filter(x=>x&&typeof x==="object"),merged=new Map(cloud.filter(x=>x&&x.id).map(x=>[x.id,x]));
  if(!currentUser||currentUser.uid!==ownerUid||localDB!==dbRef)return;
  for(const item of local)if(pendingIds.has(item.id))merged.set(item.id,item);
  savedBills=[...merged.values()].sort((a,b)=>(b.createdAtMillis||0)-(a.createdAtMillis||0));renderBillingHistory();setHistoryLoading(false);
 },err=>{console.warn("Billing history:",err);localDB.getAll("bills").then(items=>{savedBills=items.sort((a,b)=>(b.createdAtMillis||0)-(a.createdAtMillis||0));renderBillingHistory();$("billingHistoryList").insertAdjacentHTML("afterbegin",'<p class="message">Cloud unavailable — showing locally saved bills.</p>');setHistoryLoading(false);});});
}
function billDate(item){const raw=Number(item?.createdAtMillis)||Date.parse(item?.createdAt)||Date.now();const d=new Date(raw);return Number.isNaN(d.getTime())?new Date():d;}
function localDateKey(date){return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");}
function dateHeading(date){const today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);if(localDateKey(date)===localDateKey(today))return "Today";if(localDateKey(date)===localDateKey(yesterday))return "Yesterday";return date.toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long",year:"numeric"});}
function historyHaystack(x){
 if(x.__hay)return x.__hay;
 const d=billDate(x),parts=[x.receiptNumber,x.patientName,x.isPackage===true?"package "+(x.packageName||""):"",x.age,x.tokenNumber,x.finalTotal,x.cashAmount,x.transactionType==="refund"?"refund exchange":"bill",dateHeading(d),d.toLocaleDateString("en-GB"),localDateKey(d),...asArray(x.items).map(i=>i&&i.name),...asArray(x.refundItems).map(i=>i&&i.name),...asArray(x.newItems).map(i=>i&&i.name)];
 const hay=parts.filter(v=>v!==undefined&&v!==null).join(" ").toLowerCase();
 try{Object.defineProperty(x,"__hay",{value:hay,enumerable:false,configurable:true});}catch{}
 return hay;
}
function renderBillingHistory(){
 savedBills=asArray(savedBills).filter(item=>item&&typeof item==="object");const root=$("billingHistoryList");if(!root)return;if(historyObserver){historyObserver.disconnect();historyObserver=null;}
 const q=($("historySearch")?.value||"").trim().toLowerCase();
 const rows=asArray(savedBills).filter(x=>x&&typeof x==="object"&&(!q||historyHaystack(x).includes(q))).sort((a,b)=>billDate(b)-billDate(a));
 const visibleRows=rows.slice(0,q?Math.max(historyVisibleCount,60):historyVisibleCount);
 root.innerHTML="";
 if(!navigator.onLine){const off=document.createElement("p");off.className="message history-offline-note";off.textContent="You are offline — showing only bills saved on this device. Older bills will appear when the internet is back.";root.append(off);}
 if(syncNotice){const notice=document.createElement("p");notice.className="sync-status-note";notice.textContent=syncNotice;const dismiss=document.createElement("button");dismiss.type="button";dismiss.className="tiny";dismiss.textContent="Dismiss";dismiss.onclick=()=>{syncNotice="";notice.remove();};notice.append(" ",dismiss);root.append(notice);}
 if(!rows.length){root.innerHTML+='<p class="muted">No saved bills found.</p>';return;}
 const groups=new Map();visibleRows.forEach(item=>{const date=billDate(item),key=localDateKey(date);if(!groups.has(key))groups.set(key,{date,items:[]});groups.get(key).items.push(item);});
 for(const group of groups.values()){
  const section=document.createElement("section");section.className="history-date-group";
  const heading=document.createElement("div");heading.className="history-date-heading";const label=document.createElement("b");label.textContent=dateHeading(group.date);const count=document.createElement("small");count.textContent=group.items.length+" "+(group.items.length===1?"bill":"bills");heading.append(label,count);section.append(heading);
  group.items.forEach(item=>{
   const row=document.createElement("div");row.className="history-row";row.tabIndex=0;row.setAttribute("role","button");row.setAttribute("aria-label","Open receipt "+(item.receiptNumber||""));const info=document.createElement("span");info.className="history-info";info.innerHTML="<b></b><small></small>";info.querySelector("b").textContent=item.patientName||"Patient";if(item.isPackage===true){const chip=document.createElement("span");chip.className="pkg-chip";chip.textContent="PACKAGE";info.querySelector("b").append(chip);}info.querySelector("small").textContent=(item.transactionType==="refund"?"Refund / Exchange · ":"")+(item.receiptNumber||"Receipt")+" · "+billDate(item).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
   const total=document.createElement("strong");total.textContent=item.transactionType==="refund"?(item.cashDirection==="refund"?"− ":item.cashDirection==="collect"?"+ ":"")+wholeMoney(item.cashAmount):wholeMoney(item.finalTotal);if(item.transactionType==="refund")total.classList.add(item.cashDirection==="refund"?"history-refund-out":"history-refund-in");row.append(info,total);row.onclick=()=>{notify("Opening receipt "+item.receiptNumber,"info",2200);showReceipt(item);};row.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();notify("Opening receipt "+item.receiptNumber,"info",2200);showReceipt(item);}};
   if(billEditAllowed(item)){const actions=document.createElement("span");actions.className="history-actions";if(item.transactionType!=="refund"){const edit=document.createElement("button");edit.type="button";edit.className="tiny bill-edit-action";edit.textContent="Edit";edit.onclick=e=>{e.stopPropagation();beginBillEdit(item);};actions.append(edit);}const del=document.createElement("button");del.type="button";del.className="tiny danger bill-delete-action";del.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M9 6V4h6v2m3 0-1 14H7L6 6m4 4v7m4-7v7"/></svg>';del.title="Delete bill";del.setAttribute("aria-label","Delete bill "+item.receiptNumber);del.onclick=e=>{e.stopPropagation();deleteSavedBill(item);};actions.append(del);row.append(actions);}section.append(row);
  });root.append(section);
 }
 if(visibleRows.length<rows.length){const sentinel=document.createElement("div");sentinel.className="history-load-sentinel";sentinel.setAttribute("aria-live","polite");sentinel.textContent="Loading more transactions…";root.append(sentinel);if("IntersectionObserver" in window){historyObserver=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){historyObserver.disconnect();historyObserver=null;historyVisibleCount=Math.min(historyVisibleCount+9,rows.length);renderBillingHistory();}},{root:null,rootMargin:"240px 0px",threshold:0});historyObserver.observe(sentinel);}}
}
// Client-side one-hour convenience window. Firestore Rules do not impose an expiry.
function billEditExpiry(item){const created=Number(item?.createdAtMillis)||Date.parse(item?.createdAt)||0;return created>0?created+3600000:0;}
function billEditAllowed(item){const expiry=billEditExpiry(item);return expiry>0&&Date.now()<expiry;}
function beginBillEdit(item){
 if(!editingBillId&&draftHasContent()){notify("Current bill is in progress — save or hold it first, then edit the saved bill.","warning",4800);return;}
 if(!billEditAllowed(item)){alert("This bill is locked after 1 hour.");renderBillingHistory();return;}
 editingBillId=item.id;editingBillCreatedAt=Number(item.createdAtMillis)||Date.now();
 $("patientName").value=item.patientName||"";$("tokenNumber").value=item.age||"";$("discount").value=Number(item.discount)||0;setDiscountEditor(Number(item.discount)>0&&item.isPackage!==true);setPackage(item.isPackage===true,item.packageName);
 bill=asArray(item.items).filter(line=>line&&typeof line==="object").map(line=>({id:line.medicineId||crypto.randomUUID(),...(line.packingId?{packId:line.packingId}:{}),kind:line.kind==="custom"?"custom":"medicine",name:line.name,unit:line.unit||(line.kind==="custom"?"Charge":"Piece"),qty:Number(line.quantity)||1,price:Number(line.originalUnitPrice??line.unitPrice)||0,isFixedCharge:line.kind==="custom"&&line.isFixedCharge===true,roundingAllowed:line.kind!=="custom"&&line.roundingAllowed===true,adjustment:line.kind==="custom"?0:(Number(line.lineAdjustment)||0)}));
 $("saveBill").textContent="Update";$("printBill").textContent="Update & Print";$("billMessage").textContent="";
 showEditBanner(item);
 renderBill();$("billMessage").textContent="";
 document.querySelector('.nav[data-page="billing"]').click();
 notify("Bill opened for editing — add or change medicines here","info",2600);
}
function showEditBanner(item){
 $("cancelBillEdit")?.remove();
 const b=document.createElement("div");b.id="cancelBillEdit";b.className="edit-banner";
 const t=document.createElement("span");t.textContent="Editing bill "+(item.receiptNumber||"");
 const c=document.createElement("button");c.type="button";c.className="secondary";c.textContent="Cancel edit";c.onclick=cancelBillEdit;
 b.append(t,c);document.querySelector(".bill-panel")?.prepend(b);
}
function cancelBillEdit(){
 editingBillId=null;editingBillCreatedAt=0;bill=[];$("patientName").value="";$("tokenNumber").value="";$("discount").value="0";setDiscountEditor(false);setPackage(false);
 $("saveBill").textContent="Save";$("printBill").textContent="Save & Print";$("billMessage").textContent="";
 renderBill();$("cancelBillEdit")?.remove();closeAppModal();document.querySelector('.nav[data-page="history"]').click();
}
async function deleteSavedBill(item){
 if(!billEditAllowed(item)){alert("This bill is locked after 1 hour.");return;}
 if(deletingBillId===item.id)return;
 deletingBillId=item.id;
 try{
  const done=await confirmAction(item.transactionType==="refund"?"Delete transaction":"Delete bill","Delete receipt "+item.receiptNumber+"? This cannot be undone.",item.transactionType==="refund"?"Delete transaction":"Delete bill",async()=>{
   await localDB.delete("bills",item.id);await queueChange(item.id,"delete",item,"bills");
   await stock.applyBillChange(item.id,item.stockApplied,{},"Receipt "+(item.receiptNumber||"")+" deleted").catch(e=>console.warn("stock update",e));
   savedBills=savedBills.filter(x=>x.id!==item.id);renderBillingHistory();
  },"Deleting…");
  if(done){notify(item.transactionType==="refund"?"Transaction deleted":"Bill deleted","success");if(navigator.onLine)flushQueue().catch(console.warn);}
 }catch(err){notify("Delete failed: "+err.message,"error",5200);}
 finally{deletingBillId="";}
}
function printReceipt(){
 const root=$("receiptDetail");if(!root)return;
 let sheet=$("printSheet");if(!sheet){sheet=document.createElement("div");sheet.id="printSheet";document.body.append(sheet);}
 const copy=root.cloneNode(true);copy.removeAttribute("id");copy.className="print-receipt-body";
 copy.querySelectorAll(".print-hide,button").forEach(n=>n.remove());
 sheet.replaceChildren(copy);
 document.body.classList.add("print-receipt");
 let cleaned=false;
 const cleanup=()=>{if(cleaned)return;cleaned=true;document.body.classList.remove("print-receipt");sheet.replaceChildren();window.removeEventListener("afterprint",cleanup);};
 window.addEventListener("afterprint",cleanup);
 setTimeout(()=>{window.print();setTimeout(cleanup,1500);},60);
}
function showReceipt(item){
 const root=$("receiptDetail");if(!root)return;
 root.classList.remove("hidden");root.innerHTML="";
 if(item.transactionType==="refund"){
  const brand=document.createElement("div");brand.className="receipt-brand";const brandName=document.createElement("b");brandName.textContent="FRIENDS HOSPITAL PHARMACY";const brandSub=document.createElement("small");brandSub.textContent="REFUND / EXCHANGE RECEIPT";brand.append(brandName,brandSub);root.append(brand);
  const title=document.createElement("h3");title.textContent=item.receiptNumber;root.append(title);
  const meta=document.createElement("div");meta.className="receipt-meta";const patient=document.createElement("strong");patient.className="receipt-patient";patient.textContent="PATIENT: "+(item.patientName||"—");const details=document.createElement("span");details.textContent=(item.age?"Age: "+item.age+" · ":item.tokenNumber?"Token: "+item.tokenNumber+" · ":"")+new Date(item.createdAtMillis||Date.now()).toLocaleString();meta.append(patient,details);root.append(meta);
  const addSection=(heading,lines)=>{
   if(!asArray(lines).length)return;
   const label=document.createElement("h4");label.className="refund-receipt-heading";label.textContent=heading;root.append(label);
   const table=document.createElement("div");table.className="receipt-lines";const head=document.createElement("div");head.className="receipt-line receipt-head";["#","Medicine","Qty","Amount"].forEach(value=>{const cell=document.createElement("span");cell.textContent=value;head.append(cell);});table.append(head);
   asArray(lines).forEach((line,index)=>{const row=document.createElement("div");row.className="receipt-line";const serial=document.createElement("span");serial.className="receipt-serial";serial.textContent=String(index+1);const name=document.createElement("span");name.className="receipt-medicine";name.textContent=line.name;const qty=document.createElement("span");qty.className="receipt-qty";qty.textContent=String(line.quantity)+" "+(line.unit||"");const amount=document.createElement("b");amount.className="receipt-amount";amount.textContent=Math.round(Number(line.lineTotal)||0).toLocaleString("en-PK");row.append(serial,name,qty,amount);table.append(row);});root.append(table);
  };
  addSection("Returned medicines",item.refundItems);addSection("New medicines",item.newItems);
  const summary=document.createElement("div");summary.className="receipt-summary";
  const addTotal=(label,value,kind="")=>{const row=document.createElement("div");row.className="receipt-summary-row"+(kind?" "+kind:"");const l=document.createElement("span");l.textContent=label;const v=document.createElement("b");v.textContent=Math.round(Number(value)||0).toLocaleString("en-PK");row.append(l,v);summary.append(row);};
  addTotal("Returned medicines",item.returnedSubtotal);addTotal("Deduction (25%)",item.deductionAmount,"discount");addTotal("Refund credit",item.refundCredit);addTotal("New medicines",item.newSubtotal);
  addTotal(item.cashDirection==="collect"?"Cash to collect":item.cashDirection==="refund"?"Cash refunded":"Cash difference",item.cashAmount,"final");
  root.append(summary);const footer=document.createElement("p");footer.className="receipt-thanks";footer.textContent=item.cashDirection==="collect"?"Please collect the balance.":item.cashDirection==="refund"?"Refund paid to patient.":"Transaction settled.";root.append(footer);
  const actions=document.createElement("div");actions.className="receipt-detail-actions print-hide";
  if(billEditAllowed(item)){const ed=document.createElement("button");ed.type="button";ed.className="primary";ed.textContent="Edit";ed.onclick=()=>{closeAppModal();beginRefundEdit(item);};actions.append(ed);const del=document.createElement("button");del.type="button";del.className="danger-button";del.textContent="Delete";del.onclick=async()=>{closeAppModal();await deleteSavedBill(item);};actions.append(del);}
  const print=document.createElement("button");print.type="button";print.className="secondary print-hide";print.textContent="Print receipt";print.onclick=printReceipt;actions.append(print);root.append(actions);
  openAppModal(root,"Refund / Exchange "+item.receiptNumber,"Transaction details and receipt.","view");return;
 }
 const brand=document.createElement("div");brand.className="receipt-brand";
 const brandName=document.createElement("b");brandName.textContent="FRIENDS HOSPITAL PHARMACY";
 const brandSub=document.createElement("small");brandSub.textContent="PHARMACY BILL";
 brand.append(brandName,brandSub);root.append(brand);
 const title=document.createElement("h3");title.textContent=item.receiptNumber;root.append(title);
 const meta=document.createElement("div");meta.className="receipt-meta";
 const patient=document.createElement("strong");patient.className="receipt-patient";patient.textContent="PATIENT: "+(item.patientName||"—");
 const details=document.createElement("span");details.textContent=(item.age?"Age: "+item.age+" · ":item.tokenNumber?"Token: "+item.tokenNumber+" · ":"")+new Date(item.createdAtMillis||Date.now()).toLocaleString();
 meta.append(patient,details);root.append(meta);
 if(item.isPackage===true){const pk=document.createElement("div");pk.className="receipt-package";pk.textContent="PACKAGE: "+(item.packageName||"Package");root.append(pk);}
 const table=document.createElement("div");table.className="receipt-lines";
 const head=document.createElement("div");head.className="receipt-line receipt-head";
 ["#","Item","Qty","Amount"].forEach(label=>{const cell=document.createElement("span");cell.textContent=label;head.append(cell);});
 table.append(head);
 asArray(item.items).filter(line=>line&&typeof line==="object").forEach((line,index)=>{
  const row=document.createElement("div");row.className="receipt-line";
  const serial=document.createElement("span");serial.className="receipt-serial";serial.textContent=String(index+1);
  const number=document.createElement("span");number.className="receipt-number";number.textContent=String(line.itemNumber||table.children.length)+".";
  const name=document.createElement("span");name.className="receipt-medicine";name.textContent=line.name;
  const qty=document.createElement("span");qty.className="receipt-qty";qty.textContent=line.kind==="custom"&&line.isFixedCharge===true?"—":String(line.quantity)+" "+(line.unit||"");
  const amount=document.createElement("b");amount.className="receipt-amount";amount.textContent=Math.round(Number(line.lineTotal)||0).toLocaleString("en-PK");
  row.append(serial,name,qty,amount);table.append(row);
 });root.append(table);
 const summary=document.createElement("div");summary.className="receipt-summary";
 const addTotal=(label,value,kind="")=>{const row=document.createElement("div");row.className="receipt-summary-row"+(kind?" "+kind:"");const l=document.createElement("span");l.textContent=label;const v=document.createElement("b");v.textContent=Math.round(Number(value)||0).toLocaleString("en-PK");row.append(l,v);summary.append(row);};
 if(item.isPackage===true){addTotal("Items worth",item.subtotal);addTotal("Covered by package",item.discount,"discount");addTotal("TOTAL",0,"final");}
 else if(Number(item.discount)>0){addTotal("Subtotal",item.subtotal);addTotal("Discount",item.discount,"discount");addTotal("TOTAL",item.finalTotal,"final");}
 else addTotal("TOTAL",item.finalTotal,"final");
 root.append(summary);
 const footer=document.createElement("p");footer.className="receipt-thanks";footer.textContent="Thank you. Get well soon!";root.append(footer);
 const receiptActions=document.createElement("div");receiptActions.className="receipt-detail-actions print-hide";
 if(billEditAllowed(item)){const edit=document.createElement("button");edit.type="button";edit.className="primary";edit.textContent="Edit bill";edit.onclick=()=>{closeAppModal();beginBillEdit(item);};const del=document.createElement("button");del.type="button";del.className="danger-button";del.textContent="Delete bill";del.onclick=async()=>{closeAppModal();await deleteSavedBill(item);};receiptActions.append(edit,del);}
 const print=document.createElement("button");print.type="button";print.className="secondary print-hide";print.textContent="Print receipt";print.onclick=printReceipt;receiptActions.append(print);root.append(receiptActions);
 openAppModal(root,"Bill "+item.receiptNumber,"Receipt details, edit and print options.","view");
}
$("historySearch").oninput=()=>{historyVisibleCount=9;renderBillingHistory();};
function setStatementDates(){const now=new Date(),mode=$("statementPeriod").value;let from=new Date(now),to=new Date(now);if(mode==="week"){const day=(now.getDay()+6)%7;from.setDate(now.getDate()-day);from.setHours(0,0,0,0);to.setHours(23,59,59,999);}else if(mode==="month"){from=new Date(now.getFullYear(),now.getMonth(),1);to=new Date(now.getFullYear(),now.getMonth()+1,0,23,59,59,999);}else if(mode==="lastMonth"){from=new Date(now.getFullYear(),now.getMonth()-1,1);to=new Date(now.getFullYear(),now.getMonth(),0,23,59,59,999);}else if(mode==="today"){from=new Date(now);from.setHours(0,0,0,0);to=new Date(now);to.setHours(23,59,59,999);} $("statementFrom").value=localDateKey(from);$("statementTo").value=localDateKey(to);$("statementCustomDates").classList.toggle("hidden",mode!=="custom");}
function openStatement(){show("statementModal",true);$("statementPreview").innerHTML='<p class="muted">Choose a period and select Generate statement.</p>';setStatementDates();}
function closeStatement(){show("statementModal",false);$("statementPrintArea").innerHTML="";}
function generateStatement(){
 const fv=$("statementFrom").value,tv=$("statementTo").value;if(!fv||!tv||fv>tv){$("statementPreview").innerHTML='<p class="message">Please select a valid date range.</p>';return;}
 const from=new Date(fv+"T00:00:00"),to=new Date(tv+"T23:59:59.999"),rows=savedBills.filter(x=>billDate(x)>=from&&billDate(x)<=to).sort((a,b)=>billDate(a)-billDate(b));
 const total=rows.reduce((s,x)=>s+(Number(x.finalTotal)||0),0),discount=rows.reduce((s,x)=>s+(Number(x.discount)||0),0),area=$("statementPrintArea");area.innerHTML="";
 const heading=document.createElement("div");heading.className="statement-print-heading";const brand=document.createElement("b"),sub=document.createElement("span"),period=document.createElement("small");brand.textContent="FRIENDS HOSPITAL PHARMACY";sub.textContent="BILLING STATEMENT";period.textContent=from.toLocaleDateString()+" — "+to.toLocaleDateString();heading.append(brand,sub,period);area.append(heading);
 const summary=document.createElement("div");summary.className="statement-summary";[["Total bills",String(rows.length)],["Total discount",wholeMoney(discount)],["Net sales",wholeMoney(total)]].forEach(([k,v])=>{const cell=document.createElement("div"),l=document.createElement("small"),b=document.createElement("b");l.textContent=k;b.textContent=v;cell.append(l,b);summary.append(cell);});area.append(summary);
 const table=document.createElement("table");table.className="statement-table";const thead=document.createElement("thead"),trh=document.createElement("tr");["Date & time","Receipt","Patient","Amount"].forEach(t=>{const th=document.createElement("th");th.textContent=t;trh.append(th);});thead.append(trh);table.append(thead);const tbody=document.createElement("tbody");
 rows.forEach(item=>{const tr=document.createElement("tr"),d=billDate(item);[d.toLocaleString(),item.receiptNumber||"—",item.patientName||"—",wholeMoney(item.finalTotal)].forEach(v=>{const td=document.createElement("td");td.textContent=v;if(tr.children.length===3)td.className="statement-amount";tr.append(td);});tbody.append(tr);});
 if(!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=4;td.textContent="No bills found in this date range.";tr.append(td);tbody.append(tr);}table.append(tbody);area.append(table);
 $("statementPreview").innerHTML="";const note=document.createElement("p");note.className="statement-result-note";note.textContent=rows.length+" bills · Net sales "+wholeMoney(total);$("statementPreview").append(note);
}
$("statementBtn").onclick=openStatement;$("statementClose").onclick=closeStatement;$("statementPeriod").onchange=setStatementDates;$("statementGenerate").onclick=generateStatement;
$("statementPrint").onclick=()=>{if(!$("statementPrintArea").children.length)generateStatement();if($("statementPrintArea").children.length){document.body.classList.add("printing-statement");window.print();document.body.classList.remove("printing-statement");}};
$("statementModal").addEventListener("click",e=>{if(e.target===$("statementModal"))closeStatement();});

async function passwordDigest(password,salt){
 const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
 const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:180000,hash:"SHA-256"},material,256);
 return btoa(String.fromCharCode(...new Uint8Array(bits)));
}
async function saveEditModePassword(password){
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const record={salt:btoa(String.fromCharCode(...salt)),hash:await passwordDigest(password,salt),iterations:180000};
 await localDB.put("meta",record,"medicineEditPassword");
 // Share the password hash with the account so every device uses the same Edit Mode password.
 if(currentUser&&navigator.onLine){try{await withTimeout(setDoc(doc(db,"users",currentUser.uid,"meta","editModePassword"),{...record,updatedAt:serverTimestamp()}),8000,"Password sync");}catch(err){console.warn("Edit Mode password saved on this device only:",err);notify("Edit Mode password saved on this device. It could not be shared with your other devices yet.","warning",6000);}}
}
// Returns the account-wide Edit Mode password record (cloud first, then this device).
async function getEditModeRecord(){
 const local=await localDB.get("meta","medicineEditPassword");
 if(!currentUser||!navigator.onLine)return local||null;
 try{
  const ref=doc(db,"users",currentUser.uid,"meta","editModePassword"),snap=await withTimeout(getDoc(ref),8000,"Password lookup");
  if(snap.exists()){
   const c=snap.data();
   if(c&&typeof c.salt==="string"&&typeof c.hash==="string"){
    const record={salt:c.salt,hash:c.hash,iterations:Number(c.iterations)||180000};
    if(!local||local.hash!==record.hash||local.salt!==record.salt){await localDB.put("meta",record,"medicineEditPassword");if(local)notify("Edit Mode now uses the password shared by your account (the one set first).","info",6000);}
    return record;
   }
  }else if(local){try{await setDoc(ref,{salt:local.salt,hash:local.hash,iterations:Number(local.iterations)||180000,updatedAt:serverTimestamp()});}catch(err){console.warn("Could not share Edit Mode password yet:",err);}}
 }catch(err){console.warn("Edit Mode password sync unavailable; using this device:",err);}
 return local||null;
}
async function verifyEditModePassword(password,record){
 try{const salt=Uint8Array.from(atob(record.salt),c=>c.charCodeAt(0));return (await passwordDigest(password,salt))===record.hash;}catch{return false;}
}
function editModePasswordDialog(setup=false,startRecovery=false){
 return new Promise(resolve=>{
  const box=document.createElement("div");box.className="edit-mode-password";
  const first=document.createElement("input");first.type="password";first.autocomplete=setup?"new-password":"current-password";first.placeholder=setup?"Create password (6+ characters)":"Edit Mode password";
  const second=document.createElement("input");second.type="password";second.autocomplete="new-password";second.placeholder="Confirm password";second.classList.toggle("hidden",!setup);
  const error=document.createElement("p");error.className="message";
  const actions=document.createElement("div");actions.className="modal-actions";
  const cancel=document.createElement("button"),submit=document.createElement("button");cancel.type=submit.type="button";cancel.className="secondary";submit.className="primary";cancel.textContent="Cancel";submit.textContent=setup?"Set password":"Unlock";
  cancel.onclick=()=>{closeAppModal();resolve(false);};
  submit.onclick=async()=>{error.textContent="";if(first.value.length<6){error.textContent="Use at least 6 characters.";first.focus();return;}if(setup&&first.value!==second.value){error.textContent="Passwords do not match.";second.focus();return;}submit.disabled=true;try{if(setup)await saveEditModePassword(first.value);else{const record=await localDB.get("meta","medicineEditPassword");if(!record||!await verifyEditModePassword(first.value,record)){error.textContent="Incorrect password.";submit.disabled=false;first.focus();return;}}closeAppModal();resolve(true);}catch(err){error.textContent=err?.message||"Could not save password.";submit.disabled=false;}};
  actions.append(cancel,submit);box.append(first,second,error,actions);
  if(!setup){
   const forgot=document.createElement("button");forgot.type="button";forgot.className="text-button edit-mode-forgot";forgot.textContent="Forgot password?";
   forgot.onclick=async()=>{
    const recovery=document.createElement("div");recovery.className="edit-mode-password recovery-flow";
    const statusCard=document.createElement("div");statusCard.className="recovery-status-card";
    const icon=document.createElement("span");icon.className="recovery-status-icon";icon.textContent="✓";
    const title=document.createElement("b");title.textContent="Request a recovery code";
    const detail=document.createElement("p");detail.textContent="Submit one request. Our admin will verify it and send your 12-digit recovery code on WhatsApp within 24–48 hours.";
    statusCard.append(icon,title,detail);
    const status=document.createElement("p");status.className="recovery-inline-status";status.setAttribute("role","status");
    const request=document.createElement("button");request.type="button";request.className="primary full";request.textContent="Send recovery request";
    const contact=document.createElement("a");contact.href="https://wa.me/"+SUPPORT_WHATSAPP+"?text="+encodeURIComponent("I need help with Edit Mode password recovery. Registered email: "+(currentUser?.email||""));contact.target="_blank";contact.rel="noopener noreferrer";contact.className="recovery-contact";
    contact.innerHTML='<span>Code not received, or any issue? Contact this number</span><b>+92 348 631 4013</b>';contact.classList.add("hidden");
    const code=document.createElement("input");code.type="text";code.inputMode="numeric";code.autocomplete="one-time-code";code.placeholder="Enter your 12-digit recovery code";code.maxLength=12;code.inputMode="numeric";
    const verify=document.createElement("button");verify.type="button";verify.className="primary full";verify.textContent="Verify recovery code";
    const newPass=document.createElement("input");newPass.type="password";newPass.autocomplete="new-password";newPass.placeholder="New password (6+ characters)";
    const confirm=document.createElement("input");confirm.type="password";confirm.autocomplete="new-password";confirm.placeholder="Confirm new password";
    const save=document.createElement("button");save.type="button";save.className="primary full";save.textContent="Save new password";
    const fields=document.createElement("div");fields.className="hidden recovery-password-fields";fields.append(newPass,confirm,save);let verified=null;
    const showPending=()=>{
      statusCard.classList.add("is-success");icon.textContent="✓";title.textContent="Request successfully submitted";
      detail.textContent="Your request is safely received. Your recovery code will be sent to your registered WhatsApp number within 24–48 hours. Please don't submit another request.";
      request.classList.add("hidden");contact.classList.remove("hidden");status.textContent="Status: Pending admin verification.";
    };
    const loadRecoveryState=async()=>{
      status.textContent="Checking request status…";request.disabled=true;
      try{
       const [pending,cooldown]=await Promise.all([getDoc(doc(db,"editModeRecoveryRequests",currentUser.uid)),getDoc(doc(db,"editModeRecoveryCooldown",currentUser.uid))]);
       if(pending.exists()){showPending();return;}
       if(cooldown.exists()){
        const until=cooldown.data().retryAfter?.toMillis?.()||0,remaining=until-Date.now();
        if(remaining>0){statusCard.classList.add("is-success");icon.textContent="✓";title.textContent="Recovery recently completed";detail.textContent="For security, you can submit another request after the waiting period.";request.classList.add("hidden");const when=new Date(until).toLocaleString();status.textContent="You can request again after: "+when;return;}
       }
       status.textContent="";request.disabled=false;
      }catch(err){status.textContent="Unable to check request status. Please check your internet connection and try again.";request.disabled=false;}
    };
    request.onclick=async()=>{
      if(!currentUser?.uid||!currentUser.email)return;
      request.disabled=true;request.textContent="Sending request…";status.textContent="";
      try{
       const pending=await getDoc(doc(db,"editModeRecoveryRequests",currentUser.uid));
       if(pending.exists()){showPending();return;}
       const cooldown=await getDoc(doc(db,"editModeRecoveryCooldown",currentUser.uid));
       const until=cooldown.data()?.retryAfter?.toMillis?.()||0;
       if(until>Date.now()){await loadRecoveryState();return;}
       await setDoc(doc(db,"editModeRecoveryRequests",currentUser.uid),{email:currentUser.email,requestedAt:serverTimestamp()});
       showPending();
      }catch(err){status.textContent=err?.code==="permission-denied"?"Request blocked by Firestore permissions. Please contact support.":"Request could not be sent. Check your connection and try again.";request.disabled=false;request.textContent="Send recovery request";}
    };
    verify.onclick=async()=>{
      status.textContent="";verify.disabled=true;
      try{
       const enteredCode=code.value.trim();if(!/^\d{8,12}$/.test(enteredCode))throw new Error("Enter the recovery code sent by the admin.");const snap=await getDoc(doc(db,"editModeRecoveryApprovals",currentUser.uid));if(!snap.exists())throw new Error("Your request is still being reviewed. The code will be sent after approval.");
       const data=snap.data(),expiry=data.expiresAt;
       if(data.approved!==true||typeof data.codeHash!=="string"||!expiry?.toMillis||expiry.toMillis()<=Date.now())throw new Error("Code is invalid or expired. Contact support.");
       const parts=data.codeHash.split(":");if(parts.length!==2)throw new Error("Invalid approval.");
       const salt=Uint8Array.from(parts[0].match(/.{1,2}/g)||[],x=>parseInt(x,16));
       const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(enteredCode),"PBKDF2",false,["deriveBits"]);
       const derived=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:250000,hash:"SHA-256"},material,256);
       const digest=Array.from(new Uint8Array(derived),x=>x.toString(16).padStart(2,"0")).join("");
       if(digest!==parts[1])throw new Error("Incorrect recovery code. Please check it.");
       verified=data;code.disabled=true;verify.classList.add("hidden");fields.classList.remove("hidden");status.textContent="✓ Code verified. Now create your new password.";
      }catch(err){status.textContent=err?.message||"Verification failed.";verify.disabled=false;}
    };
    save.onclick=async()=>{
      status.textContent="";
      if(newPass.value.length<6||newPass.value!==confirm.value){status.textContent="Enter matching passwords (6+ characters).";return;}
      save.disabled=true;
      try{
       const latest=await getDoc(doc(db,"editModeRecoveryApprovals",currentUser.uid));
       if(!verified||!latest.exists()||latest.data().codeHash!==verified.codeHash)throw new Error("Approval changed. Verify the code again.");
       await saveEditModePassword(newPass.value);await deleteDoc(doc(db,"editModeRecoveryApprovals",currentUser.uid));
       closeAppModal();resolve(true);
      }catch(err){status.textContent=err?.message||"Could not save password.";save.disabled=false;}
    };
    const back=document.createElement("button");back.type="button";back.className="text-button";back.textContent="← Back";back.onclick=()=>openAppModal(box,"Unlock Edit Mode","","edit-password");
    recovery.append(statusCard,status,request,contact,code,verify,fields,back);
    openAppModal(recovery,startRecovery?"Change Edit Mode password":"Recover Edit Mode password",startRecovery?"The admin approves every password change.":"","recovery");loadRecoveryState();
   };box.append(forgot);
  }
  openAppModal(box,setup?"Set Edit Mode Password":"Unlock Edit Mode","","edit-password");first.focus();
  if(startRecovery&&!setup){const f=box.querySelector(".edit-mode-forgot");if(f)f.click();}
 });
}
async function enableMedicineEditMode(){
 if(!currentUser||!localDB)return;
 const record=await getEditModeRecord();
 const ok=await editModePasswordDialog(!record);
 if(!ok){$("medicineEditMode").checked=false;medicineModeEnabled=false;await localDB.put("meta",false,"medicineModeEnabled");renderMedicines($("medicineSearch").value);renderBillSearch($("billSearch")?.value||"");return;}
 const mins=await editModeDurationDialog();
 if(!mins){$("medicineEditMode").checked=false;medicineModeEnabled=false;return;}
 medicineModeUntil=Date.now()+mins*60000;medicineModeEnabled=true;$("medicineEditMode").checked=true;updateEditModeRemaining();renderMedicines($("medicineSearch").value);renderBillSearch($("billSearch")?.value||"");
}
$("medicineEditMode").onchange=async()=>{
 if($("medicineEditMode").checked){$("medicineEditMode").checked=false;await enableMedicineEditMode();return;}
 medicineModeEnabled=false;await localDB.put("meta",false,"medicineModeEnabled");if(modalKind==="medicine")closeMedicineModal();renderMedicines($("medicineSearch").value);renderBillSearch($("billSearch")?.value||"");updateEditModeRemaining();
};
let medicineModeUntil=0;
function editModeDurationDialog(){
 return new Promise(resolve=>{
  let saved=120;try{saved=Number(localStorage.getItem("editModeDuration"))||120;}catch{}
  let mins=saved;
  const box=document.createElement("div");box.className="edit-duration";
  const chips=document.createElement("div");chips.className="dur-chips";
  const custom=document.createElement("input");custom.type="number";custom.min="1";custom.max="1440";custom.inputMode="numeric";custom.placeholder="Custom";custom.className="dur-custom";
  const err=document.createElement("p");err.className="message";
  const label=m=>m<60?m+" min":(m%60?Math.floor(m/60)+"h "+m%60+"m":(m/60)+(m===60?" hour":" hours"));
  const presets=[5,15,30,60,120,240,480];
  const paint=()=>{[...chips.children].forEach(c=>c.classList.toggle("on",Number(c.dataset.m)===mins&&!custom.value));};
  presets.forEach(m=>{const b=document.createElement("button");b.type="button";b.className="dur-chip";b.dataset.m=m;b.textContent=label(m);b.onclick=()=>{mins=m;custom.value="";err.textContent="";paint();};chips.append(b);});
  if(!presets.includes(saved)){custom.value=saved;}
  custom.oninput=()=>{const v=Math.floor(Number(custom.value));if(v>=1)mins=v;err.textContent="";paint();};
  const row=document.createElement("label");row.className="dur-custom-row";const sp=document.createElement("span");sp.textContent="Or enter minutes";const unit=document.createElement("small");unit.textContent="min (1–1440)";row.append(sp,custom,unit);
  const actions=document.createElement("div");actions.className="modal-actions";
  const cancel=document.createElement("button"),go=document.createElement("button");cancel.type=go.type="button";cancel.className="secondary";go.className="primary";cancel.textContent="Cancel";go.textContent="Start Edit Mode";
  cancel.onclick=()=>{closeAppModal();resolve(0);};
  go.onclick=()=>{const v=custom.value?Math.floor(Number(custom.value)):mins;if(!(v>=1&&v<=1440)){err.textContent="Enter 1 to 1440 minutes.";custom.focus();return;}try{localStorage.setItem("editModeDuration",String(v));}catch{}closeAppModal();resolve(v);};
  actions.append(cancel,go);box.append(chips,row,err,actions);paint();
  openAppModal(box,"Keep Edit Mode on for","It turns off by itself after this time.","edit-duration");
 });
}
$("editModeChange")?.addEventListener("click",async()=>{if(!medicineModeEnabled)return;const mins=await editModeDurationDialog();if(mins){medicineModeUntil=Date.now()+mins*60000;updateEditModeRemaining();}});
$("editPassChange")?.addEventListener("click",async()=>{if(!currentUser||!localDB)return;const record=await getEditModeRecord();await editModePasswordDialog(!record,!!record);});
function updateEditModeRemaining(){const el=$("editModeRemaining");const chg=$("editModeChange");if(chg)chg.classList.toggle("hidden",!medicineModeEnabled);if(!el)return;if(!medicineModeEnabled){el.textContent="";return;}const tot=Math.max(1,Math.ceil((medicineModeUntil-Date.now())/60000)),h=Math.floor(tot/60),m=tot%60;el.textContent="Auto-off in "+(h?h+"h ":"")+m+"m";}
async function editModeExpiryTick(){
 if(!medicineModeEnabled)return;
 if(Date.now()<medicineModeUntil){updateEditModeRemaining();return;}
 if(modalKind==="medicine")return;
 medicineModeEnabled=false;$("medicineEditMode").checked=false;await localDB.put("meta",false,"medicineModeEnabled").catch(()=>{});renderMedicines($("medicineSearch").value);renderBillSearch($("billSearch")?.value||"");updateEditModeRemaining();notify("Edit mode turned off automatically. Turn it on again from Settings when needed.","info",6000);
}
setInterval(()=>{editModeExpiryTick().catch(()=>{});},20000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)editModeExpiryTick().catch(()=>{});});
function showNewPackingFields(){const mode=$("medicineImageMode"),fields=$("newPackingFields"),hint=$("packingModeHint"),replaceTab=$("packingReplaceTab"),newTab=$("packingNewTab");if(mode&&fields){const isNew=mode.value==="new";fields.classList.toggle("hidden",!isNew);if(hint)hint.textContent=isNew?"A separate packing will be saved with its own name, unit, price and image. Your current packing will remain unchanged.":"Current packing image will be updated. Its name, unit and price will stay unchanged.";if(replaceTab){replaceTab.classList.toggle("active",!isNew);replaceTab.setAttribute("aria-pressed",String(!isNew));}if(newTab){newTab.classList.toggle("active",isNew);newTab.setAttribute("aria-pressed",String(isNew));}}}
$("medicineImageMode").onchange=showNewPackingFields;
$("packingReplaceTab").onclick=()=>{$("medicineImageMode").value="replace";showNewPackingFields();};
$("packingNewTab").onclick=()=>{$("medicineImageMode").value="new";showNewPackingFields();};
$("changeMedicineImage").onclick=()=>{if(!medicineModeEnabled)return;$("medicineImage").click();};
$("medicineImage").onchange=()=>{const file=$("medicineImage").files?.[0];if(!file){const existing=medicines.find(m=>m.id===$("medicineId").value);$("medicineForm").classList.remove("image-chosen");if(existing?.image)showMedicineImagePreview(existing.image);else resetMedicineImagePreview();return;}if(!file.type.startsWith("image/")){alert("Please select a valid image.");$("medicineImage").value="";return;}if(file.size>8*1024*1024){alert("Image must be 8 MB or smaller.");$("medicineImage").value="";return;}const reader=new FileReader();reader.onload=()=>{medicineImageRotation=0;medicineImageCrop=false;showMedicineImagePreview(reader.result);$("medicineForm").classList.add("image-chosen");openMedicineImageEditor();};reader.readAsDataURL(file);};
if($("saveName"))$("saveName").onclick=async()=>{if(!currentUser)return;try{await updateProfile(currentUser,{displayName:$("displayName").value.trim()});$("userLabel").textContent=$("displayName").value.trim()||currentUser.email;notify("Display name updated","success");}catch(err){notify("Could not update display name: "+err.message,"error",5200);}};
function backupImageCount(items){const images=new Set();for(const m of asArray(items)){if(typeof m?.image==="string"&&m.image)images.add(m.image);for(const p of asArray(m?.packagings))if(typeof p?.image==="string"&&p.image)images.add(p.image);}return images.size;}
async function portableBackupImage(value){
 if(typeof value!=="string"||!value||value.startsWith("data:")||!value.includes("firebasestorage.googleapis.com"))return value||"";
 const response=await fetch(value);if(!response.ok)throw Error("A Firebase image could not be included in the backup (HTTP "+response.status+"). Keep the old backup and retry.");
 const blob=await response.blob();if(blob.size>8*1024*1024)throw Error("An image is larger than the 8 MB upload limit.");
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary="";
 for(let offset=0;offset<bytes.length;offset+=0x8000)binary+=String.fromCharCode(...bytes.subarray(offset,offset+0x8000));
 return "data:"+(blob.type||"image/png")+";base64,"+btoa(binary);
}
async function makePortableBackupMedicines(items){
 const result=[];
 for(const source of items){
  const medicine={...source,image:await portableBackupImage(source.image)};
  if(Array.isArray(source.packagings)){medicine.packagings=[];for(const pack of source.packagings)medicine.packagings.push({...pack,image:await portableBackupImage(pack?.image)});}
  result.push(medicine);
 }
 return result;
}
function backupChoice(title,description,choices){
 return new Promise(resolve=>{
  const wrap=document.createElement("div");wrap.className="backup-choice-dialog";
  const intro=document.createElement("p");intro.className="muted small-text";intro.textContent=description;wrap.append(intro);
  const actions=document.createElement("div");actions.className="modal-actions";
  for(const choice of choices){const btn=document.createElement("button");btn.type="button";btn.className=choice.primary?"primary":"secondary";btn.textContent=choice.label;btn.onclick=()=>{closeAppModal();resolve(choice.value);};actions.append(btn);}
  const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";cancel.onclick=()=>{closeAppModal();resolve(null);};
  wrap.append(actions,cancel);openAppModal(wrap,title,"Choose what to "+(title.toLowerCase().includes("export")?"export":"import"),"content");
 });
}
async function exportBackup(){
 if(!currentUser||!localDB)throw Error("Please sign in before exporting.");
 const mode=await backupChoice("Export backup","Choose complete backup, all medicines only, or select individual medicines.",[
  {label:"Complete data",value:"all",primary:true},{label:"All medicines only",value:"medicines"},{label:"Select medicines",value:"selected"}
 ]);
 if(!mode)return;
 const allMedicines=(await localDB.getAll("medicines")).filter(x=>x&&x.id&&x.name);
 const allBills=(await localDB.getAll("bills")).filter(x=>x&&x.id&&x.receiptNumber);
 let chosen=allMedicines;
 if(mode==="selected"){
  const wrap=document.createElement("div");wrap.className="backup-medicine-picker";
  const search=document.createElement("input");search.type="search";search.placeholder="Search medicines";search.className="backup-picker-search";
  const list=document.createElement("div");list.className="backup-picker-list";
  const checks=[];
  for(const medicine of allMedicines){const label=document.createElement("label");label.className="backup-picker-row";const input=document.createElement("input");input.type="checkbox";input.value=medicine.id;input.checked=true;const name=document.createElement("span");name.textContent=medicine.name;label.append(input,name);list.append(label);checks.push({label,input,name});}
  search.oninput=()=>{const q=search.value.trim().toLowerCase();for(const item of checks)item.label.hidden=!item.name.textContent.toLowerCase().includes(q);};
  const top=document.createElement("div");top.className="backup-picker-actions";
  const selectAll=document.createElement("button");selectAll.type="button";selectAll.className="secondary";selectAll.textContent="Select all";selectAll.onclick=()=>checks.forEach(x=>x.input.checked=true);
  const selectNone=document.createElement("button");selectNone.type="button";selectNone.className="secondary";selectNone.textContent="Clear";selectNone.onclick=()=>checks.forEach(x=>x.input.checked=false);
  top.append(selectAll,selectNone);wrap.append(search,top,list);
  const actions=document.createElement("div");actions.className="modal-actions";
  const cancel=document.createElement("button");cancel.type="button";cancel.className="secondary";cancel.textContent="Cancel";
  const save=document.createElement("button");save.type="button";save.className="primary";save.textContent="Export selected";
  const result=await new Promise(resolve=>{cancel.onclick=()=>{closeAppModal();resolve(null);};save.onclick=()=>{const ids=new Set(checks.filter(x=>x.input.checked).map(x=>x.input.value));closeAppModal();resolve(allMedicines.filter(x=>ids.has(x.id)));};actions.append(cancel,save);wrap.append(actions);openAppModal(wrap,"Select medicines","Choose the medicines to include in this file.","content");});
  if(!result)return;chosen=result;
 }
 const portable=await makePortableBackupMedicines(chosen);
 const includeBills=mode==="all";
 const stockRows=includeBills?(await localDB.getAll("stock")).filter(r=>r&&r.id&&r.cfg):[],heldRows=includeBills?asArray(pendingBills).filter(x=>x&&typeof x==="object"):[];
 const billDraftRow=includeBills?await localDB.get("meta","activeBillDraft"):null,refundDraftRow=includeBills?await localDB.get("meta","activeRefundDraft"):null;
 const backup={format:"friends-pharmacy-backup",version:4,backupType:includeBills?"complete":mode==="selected"?"selected-medicines":"medicines-only",exportedAt:new Date().toISOString(),ownerUid:currentUser.uid,manifest:{stockCount:includeBills?stockRows.length:0,heldBillCount:includeBills?heldRows.length:0,medicineCount:portable.length,billCount:includeBills?allBills.length:0,imageCount:backupImageCount(portable)},medicines:portable,bills:includeBills?allBills:[],...(includeBills?{stock:stockRows,heldBills:heldRows,kitGroups:includeBills?sets.exportData():[],drafts:{bill:billDraftRow||null,refund:refundDraftRow||null}}:{})};
 const verified=JSON.parse(JSON.stringify(backup));
 if(verified.medicines.length!==backup.manifest.medicineCount||verified.bills.length!==backup.manifest.billCount||backupImageCount(verified.medicines)!==backup.manifest.imageCount||(includeBills&&((verified.stock||[]).length!==backup.manifest.stockCount||(verified.heldBills||[]).length!==backup.manifest.heldBillCount||(!!verified.drafts.bill)!==(!!billDraftRow)||(!!verified.drafts.refund)!==(!!refundDraftRow))))throw Error("Backup verification failed.");
 const blob=new Blob([JSON.stringify(verified,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
 a.href=url;a.download="friends-pharmacy-"+backup.backupType+"-"+new Date().toISOString().slice(0,10)+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
 const line="Export complete: "+portable.length+" medicines, "+backup.manifest.imageCount+" images, "+backup.manifest.billCount+" bills.";
 const node=$("importStatus");if(node){node.textContent=line;node.className="message success";}notify(line,"success",7000);
}
$("exportData").onclick=async()=>{const button=$("exportData"),releaseExport=busyStart(button,"Exporting…");try{await exportBackup();}catch(err){console.error("Backup export failed:",err);const line="Export failed: "+(err?.message||"Unknown error");const node=$("importStatus");if(node){node.textContent=line;node.className="message error";}notify(line,"error",10000);}finally{releaseExport();}};


let installPrompt=null;function updateInstallButton(){const installed=window.matchMedia("(display-mode: standalone)").matches||window.navigator.standalone===true;show("installAppWrap",!!installPrompt&&!installed);}window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();installPrompt=e;updateInstallButton();});window.addEventListener("appinstalled",()=>{installPrompt=null;updateInstallButton();});$("installAppBtn").onclick=async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;updateInstallButton();};window.matchMedia("(display-mode: standalone)").addEventListener?.("change",updateInstallButton);function showUpdateBanner(){
 if($("updateBanner"))return;
 const bar=document.createElement("div");bar.id="updateBanner";bar.className="update-banner";bar.setAttribute("role","status");
 const text=document.createElement("span");text.textContent="A new version of the app is ready.";
 const refresh=document.createElement("button");refresh.type="button";refresh.className="primary";refresh.textContent="Refresh now";refresh.onclick=()=>location.reload();
 const later=document.createElement("button");later.type="button";later.className="text-button";later.textContent="Later";later.onclick=()=>bar.remove();
 bar.append(text,refresh,later);document.body.append(bar);
}
if("serviceWorker" in navigator){const hadController=!!navigator.serviceWorker.controller;navigator.serviceWorker.addEventListener("controllerchange",()=>{if(hadController)showUpdateBanner();});window.addEventListener("load",()=>navigator.serviceWorker.register("./service-worker.js",{updateViaCache:"none"}).then(reg=>{setInterval(()=>reg.update().catch(()=>{}),30*60*1000);}).catch(err=>console.warn("Service worker:",err)));}updateInstallButton();
$("importData").addEventListener("click",e=>{if(!medicineModeEnabled){e.preventDefault();notify("Turn on Medicine Edit Mode in Settings first, then restore a backup.","warning",5200);}});
$("importData").onchange=async e=>{
 const file=e.target.files?.[0];if(!file)return;
 if(!medicineModeEnabled){e.target.value="";notify("Turn on Medicine Edit Mode in Settings first, then restore a backup.","warning",5200);return;}
 const button=$("importData");button.disabled=true;const importLabel=button.closest("label");importLabel?.classList.add("is-busy");
 const statusNode=$("importStatus");
 const showImportStatus=(line,type="success")=>{if(statusNode){statusNode.textContent=line;statusNode.className="message "+type;}notify(line,type,10000);};
 try{
  if(!currentUser||!localDB)throw Error("Please sign in before importing.");
  const data=JSON.parse(await file.text());
  if(!data||typeof data!=="object"||!Array.isArray(data.medicines))throw Error("Invalid backup file: medicine list is missing.");
  if(data.bills!==undefined&&!Array.isArray(data.bills))throw Error("Invalid backup file: bills list is invalid.");
  const mode=await backupChoice("Import backup","Choose whether to restore all data in this file or medicines only.",[
   {label:"Complete data",value:"all",primary:true},{label:"Medicines only",value:"medicines"}
  ]);
  if(!mode){showImportStatus("Import cancelled. No data was changed.","info");return;}
  const uid=currentUser.uid,dbRef=localDB;
  let importedMedicines=0,importedBills=0,rejected=0;
  const importedMedicineIds=[],importedBillIds=[];
  for(const raw of data.medicines){
   if(!raw||!raw.id||!raw.name){rejected++;continue;}
   const medicine=normalizeMedicine({...raw,id:safeDocId(raw.id),name:String(raw.name).trim()});
   if(!medicine||!medicine.id||!medicine.name){rejected++;continue;}
   await dbRef.put("medicines",medicine);await queueChange(medicine.id,"set",medicine,"medicines");
   importedMedicineIds.push(medicine.id);importedMedicines++;
  }
  if(mode==="all"){
   for(const raw of (data.bills||[])){
    if(!raw||!raw.id||!raw.receiptNumber){rejected++;continue;}
    const restored={...raw,id:safeDocId(raw.id),ownerUid:uid,createdAtMillis:Number(raw.createdAtMillis)||Date.now()};
    await dbRef.put("bills",restored);await queueChange(restored.id,"set",restored,"bills");
    importedBillIds.push(restored.id);importedBills++;
   }
   if(importedBills){const allBills=await dbRef.getAll("bills");const maxNumber=allBills.reduce((max,item)=>Math.max(max,Number(String(item.receiptNumber||"").replace(/^B-/,""))||0),0);await dbRef.put("meta",maxNumber,"billCounter");}
  }
  let restoredDrafts=0;
  if(mode==="all"){
   medicines=await dbRef.getAll("medicines");
   if(Array.isArray(data.kitGroups)&&data.kitGroups.length){await sets.restore(data.kitGroups).catch(err=>{console.warn("Sets restore:",err);rejected++;});}
   if(Array.isArray(data.stock)&&data.stock.length){const rows=data.stock.filter(r=>r&&r.id&&r.cfg).map(r=>({...r,id:safeDocId(r.id)}));await stock.restoreFromBackup(rows).catch(err=>{console.warn("Stock restore:",err);rejected++;});}
   if(data.drafts&&typeof data.drafts==="object"){
    // Never overwrite work in progress: drafts are restored only when this device has none (they appear after the app is reopened).
    for(const [key,name] of [["bill","activeBillDraft"],["refund","activeRefundDraft"]]){const d=data.drafts[key];if(d&&typeof d==="object"&&!await dbRef.get("meta",name)){await dbRef.put("meta",d,name);restoredDrafts++;}}
   }
   if(Array.isArray(data.heldBills)&&data.heldBills.length){const have=new Set(asArray(pendingBills).map(x=>x?.id));const extra=data.heldBills.filter(x=>x&&typeof x==="object"&&!have.has(x.id));if(extra.length){pendingBills=[...asArray(pendingBills),...extra];await persistPendingBills();}}
  }
  medicines=await dbRef.getAll("medicines");
  if(currentUser?.uid!==uid||localDB!==dbRef)throw Error("Account changed during import.");
  // Verify what was written, not what was attempted.
  const haveMeds=new Set(medicines.map(x=>x.id)),haveBills=new Set((await dbRef.getAll("bills")).map(x=>x.id));
  rejected+=importedMedicineIds.filter(id=>!haveMeds.has(id)).length+importedBillIds.filter(id=>!haveBills.has(id)).length;
  let restoredStock=0;
  if(mode==="all"&&Array.isArray(data.stock)){const haveStock=new Set((await dbRef.getAll("stock")).filter(r=>r&&r.cfg).map(r=>r.id));const wanted=data.stock.filter(r=>r&&r.id&&r.cfg&&haveMeds.has(safeDocId(r.id)));restoredStock=wanted.filter(r=>haveStock.has(safeDocId(r.id))).length;rejected+=wanted.length-restoredStock;}
  renderMedicines($("medicineSearch")?.value||"");
  if(navigator.onLine){ignoreSyncBackoff=true;await flushQueue();}
  const remaining=await listPendingMeta(dbRef);
  const pendingMedicineIds=new Set(remaining.filter(x=>(x.collectionName||"medicines")==="medicines").map(x=>x.targetId||x.id));
  const pendingBillIds=new Set(remaining.filter(x=>x.collectionName==="bills").map(x=>x.targetId||x.id));
  const pendingMedicines=importedMedicineIds.filter(id=>pendingMedicineIds.has(id)).length;
  const pendingBillCount=importedBillIds.filter(id=>pendingBillIds.has(id)).length;
  const pendingTotal=pendingMedicines+pendingBillCount;
  const line="Import complete ("+(mode==="all"?"complete data":"medicines only")+"): "+importedMedicines+" medicines, "+backupImageCount(data.medicines)+" images, "+importedBills+" bills imported"+(mode==="all"?", "+restoredStock+" stock items, "+restoredDrafts+" draft(s)":"")+". "+(pendingTotal?pendingTotal+" record(s) pending Firebase sync.":"All imported records synced or no sync was required.")+(rejected?" "+rejected+" invalid record(s) skipped.":"");
  showImportStatus(line,pendingTotal||rejected?"warning":"success");
  await updatePendingPanel();
 }catch(err){
  console.error("Backup import failed:",err);
  showImportStatus("Import failed: "+(err?.message||"Unknown error")+". Local records already written are preserved; keep this backup file.","error");
 }finally{button.disabled=false;importLabel?.classList.remove("is-busy");e.target.value="";await updatePendingPanel();}
};

$("addCustomItemBtn").onclick=()=>openCustomItemForm();

// Mobile: floating bill total (visible on Billing while items are in the bill; tap to jump to Save)
(()=>{const bar=document.getElementById("billTotalBar"),ft=document.getElementById("finalTotal"),items=document.getElementById("billItems");if(!bar||!ft||!items)return;
 const upd=()=>{try{const n=items.querySelectorAll("[data-id],.bill-item,.cart-item,li,tr").length;const hasItems=!items.querySelector(".muted")&&items.children.length>0;const onBilling=!document.getElementById("billingPage")?.classList.contains("hidden");const count=hasItems?items.children.length:0;
  document.getElementById("billTotalBarCount").textContent=count+(count===1?" item":" items");document.getElementById("billTotalBarAmt").textContent=ft.textContent.trim();
  bar.classList.toggle("show",onBilling&&count>0);}catch(e){}};
 new MutationObserver(upd).observe(items,{childList:true,subtree:true});new MutationObserver(upd).observe(ft,{childList:true,characterData:true,subtree:true});
 const pg=document.getElementById("billingPage");if(pg)new MutationObserver(upd).observe(pg,{attributes:true,attributeFilter:["class"]});
 bar.onclick=()=>document.getElementById("saveBill")?.scrollIntoView({behavior:"smooth",block:"center"});upd();})();

// Mobile keyboard: keep the focused field comfortably above the keyboard; hide the tab bar while typing.
(()=>{const isText=el=>el&&/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)&&!["checkbox","radio","button","submit","file","range"].includes(el.type);
 const mobile=()=>matchMedia("(max-width:760px)").matches;
 document.addEventListener("focusin",e=>{const el=e.target;if(!isText(el)||!mobile())return;document.body.classList.add("kb-open");
  [250,550].forEach(t=>setTimeout(()=>{if(document.activeElement===el)el.scrollIntoView({block:"center",behavior:"smooth"});},t));});
 document.addEventListener("focusout",()=>{setTimeout(()=>{if(!isText(document.activeElement))document.body.classList.remove("kb-open");},120);});
})();
window.__appBooted=true;
