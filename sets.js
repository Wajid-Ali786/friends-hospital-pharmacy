// Sets: ready-made groups of items (OT, Dressing, Detention...) that go into a cart and then into the bill.
// Data model (one Firestore doc per group: users/{uid}/itemGroups/{groupId}):
//   group = {id,name,color,icon,order,updatedAt,
//            items:[{id,kind:"medicine"|"custom",medicineId?,packId?,name,unit?,price?,qty}],
//            sets:[{id,name,items:[{itemId,qty}]}]}
// Medicine items never store a price: name/price always come live from the medicine list.
// Custom items (not in the medicine list) keep their own name/unit/price (price may be empty = ask when used).

const COLORS=["#1f8a5b","#2a6fdb","#d9822b","#c2415b","#7a56c8","#13929e"];
const UNITS=["Piece","Pack","Box","Bottle","Strip","Tablet","Capsule","Injection","Syrup","Packet"];
const ICONS={
 ot:'<path d="M3 12h4l2.500-6 4 12 2.500-6H21"/>',
 dress:'<rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-35 12 12)"/><path d="M10 10.5l3.5 3.5M12.5 8.5l3.5 3.5"/>',
 bed:'<path d="M3 18V7"/><path d="M3 14h18v4"/><path d="M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.6"/>',
 pill:'<rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)"/><path d="M9.5 9.5l5 5"/>',
 box:'<path d="M12 2 3 7v10l9 5 9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
 drop:'<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/>',
 cart:'<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20 7H6"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',
 edit:'<path d="M12 20h9"/><path d="M16.500 3.500a2.100 2.100 0 0 1 3 3L7 19l-4 1 1-4z"/>',
 trash:'<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
 check:'<path d="m5 12 5 5 9-10"/>',
 chev:'<path d="m9 6 6 6-6 6"/>',
 search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.500-3.500"/>',
 warn:'<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/>',
 sparkle:'<path d="M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800z"/>'
};
const GROUP_ICONS=["ot","dress","bed","pill","box","drop"];
const svg=(n,c="")=>'<svg class="st-i '+c+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICONS[n]+"</svg>";
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const uid8=()=>crypto.randomUUID();
const clean=o=>JSON.parse(JSON.stringify(o));
const money=n=>"Rs. "+(Math.round((Number(n)||0)*100)/100).toLocaleString("en-US");
const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9 ]+/g," ").replace(/\s+/g," ").trim();


export function createSets(ctx){
 const {$,notify,openAppModal,closeAppModal,confirmAction}=ctx;
 let uid=null,dbRef=null,groups=[],cart=[],activeId="",term="",unsub=null,lastEdit=false,timer=null,fab=null;

 const root=()=>$("setsRoot");
 const pageOpen=()=>{const p=$("setsPage");return !!p&&!p.classList.contains("hidden");};
 const sortedGroups=()=>groups.slice().sort((a,b)=>(a.order||0)-(b.order||0)||String(a.name).localeCompare(String(b.name)));
 const active=()=>groups.find(g=>g.id===activeId)||sortedGroups()[0]||null;
 const needEdit=()=>{if(ctx.editMode())return true;notify("Turn on Medicine Edit Mode in Settings to change groups and sets.","warning",4800);return false;};
 const med=id=>asArr(ctx.medicines()).find(m=>m&&m.id===id);
 const asArr=v=>Array.isArray(v)?v:[];
 const activePacks=m=>asArr(m?.packagings).filter(p=>p&&p.active!==false);

 // ---------- storage ----------
 async function saveLocal(){if(dbRef)await dbRef.put("meta",clean(groups),"kitGroups").catch(()=>{});}
 async function saveCart(){if(dbRef)await dbRef.put("meta",clean(cart),"kitCart").catch(()=>{});}
 async function persistGroup(g){
  g.updatedAt=Date.now();
  const i=groups.findIndex(x=>x.id===g.id);if(i<0)groups.push(g);else groups[i]=g;
  await saveLocal();
  await ctx.queue(g.id,"set",clean(g),"itemGroups");
  ctx.flush().catch(()=>{});
 }
 async function removeGroup(g){
  groups=groups.filter(x=>x.id!==g.id);if(activeId===g.id)activeId="";
  cart=cart.filter(l=>l.groupId!==g.id);
  await saveLocal();await saveCart();await ctx.queue(g.id,"delete",null,"itemGroups");ctx.flush().catch(()=>{});
 }
 async function start(userId,db){
  uid=userId;dbRef=db;groups=[];cart=[];
  try{groups=asArr(await dbRef.get("meta","kitGroups")).filter(g=>g&&g.id);cart=asArr(await dbRef.get("meta","kitCart"));}catch{}
  render();
  if(unsub)unsub();
  try{
   unsub=ctx.onSnapshot(ctx.collection(ctx.db,"users",uid,"itemGroups"),async snap=>{
    if(ctx.uid()!==uid||ctx.localDB()!==dbRef)return;
    let changed=false;
    for(const ch of snap.docChanges()){
     const id=ch.doc.id;
     let pend=null;try{pend=await dbRef.get("pending","itemGroups:"+id);}catch{}
     if(pend)continue; // a local change is waiting to upload: it wins
     if(ch.type==="removed"){const n=groups.length;groups=groups.filter(g=>g.id!==id);if(groups.length!==n)changed=true;}
     else{const g=normGroup({...ch.doc.data(),id});const i=groups.findIndex(x=>x.id===id);if(i<0)groups.push(g);else if((g.updatedAt||0)>=(groups[i].updatedAt||0))groups[i]=g;else continue;changed=true;}
    }
    if(changed){cleanCart();await saveLocal();await saveCart();render();}
   },err=>console.warn("sets listener:",err?.code||err));
  }catch(e){console.warn("sets start",e);}
  if(timer)clearInterval(timer);
  timer=setInterval(()=>{const e=!!ctx.editMode();if(e!==lastEdit){lastEdit=e;render();}else if(pageOpen())refreshFab();},1500);
 }
 function stop(){if(unsub)unsub();unsub=null;if(timer)clearInterval(timer);timer=null;uid=null;dbRef=null;groups=[];cart=[];activeId="";updateFab();}
 function normGroup(g){return {id:g.id,name:String(g.name||"Group"),color:Math.max(0,Math.min(COLORS.length-1,Number(g.color)||0)),icon:GROUP_ICONS.includes(g.icon)?g.icon:"box",order:Number(g.order)||0,updatedAt:Number(g.updatedAt)||0,
  items:asArr(g.items).filter(x=>x&&x.id).map(x=>({id:x.id,kind:x.kind==="medicine"?"medicine":"custom",...(x.medicineId?{medicineId:x.medicineId}:{}),...(x.packId?{packId:x.packId}:{}),name:String(x.name||""),...(x.unit?{unit:String(x.unit)}:{}),...(Number(x.price)>0?{price:Number(x.price)}:{}),qty:Math.max(1,Math.floor(Number(x.qty))||1)})),
  sets:asArr(g.sets).filter(s=>s&&s.id).map(s=>({id:s.id,name:String(s.name||"Set"),items:asArr(s.items).filter(i=>i&&i.itemId).map(i=>({itemId:i.itemId,qty:Math.max(1,Math.floor(Number(i.qty))||1)}))}))};}
 function cleanCart(){const ids=new Set();groups.forEach(g=>g.items.forEach(i=>ids.add(i.id)));cart=cart.filter(l=>ids.has(l.itemId));}

 // ---------- item resolution ----------
 function findItem(itemId){for(const g of groups){const it=g.items.find(i=>i.id===itemId);if(it)return {g,it};}return null;}
 function resolve(it,line){
  if(it.kind==="medicine"){
   const m=med(it.medicineId);
   if(!m)return {ok:false,name:it.name||"Medicine",why:"Medicine removed from the list",unit:it.unit||"",price:0,custom:false};
   const packs=activePacks(m);const pack=(line?.packId&&packs.find(p=>p.id===line.packId))||(it.packId&&packs.find(p=>p.id===it.packId))||packs.find(p=>p.isCurrent)||packs[0]||null;
   const multi=packs.length>1;
   return {ok:true,m,pack,packs,multi,name:multi&&pack?m.name+" ("+(pack.name||"packing")+")":m.name,unit:pack?.unit||m.unit||"Tablet",price:Number(pack?pack.price:(m.price??m.tabletPrice))||0,custom:false,image:pack?.image||m.image||""};
  }
  const price=Number(line?.price)>0?Number(line.price):(Number(it.price)>0?Number(it.price):0);
  return {ok:true,name:it.name,unit:it.unit||"Piece",price,custom:true,needsPrice:!(price>0)};
 }

 // ---------- cart ----------
 const inCart=id=>cart.find(l=>l.itemId===id);
 const cartCount=()=>cart.reduce((n,l)=>n+(Number(l.qty)||0),0);
 function addToCart(g,it,qty){
  const q=Math.max(1,Math.floor(Number(qty))||1);const l=inCart(it.id);
  if(l)l.qty+=q;else cart.push({itemId:it.id,groupId:g.id,qty:q});
  saveCart();
 }
 function setQty(id,q){const l=inCart(id);if(!l)return;if(q<=0)cart=cart.filter(x=>x.itemId!==id);else l.qty=Math.min(9999,q);saveCart();}
 function usableRows(g,s){return s.items.map(row=>({row,it:g.items.find(i=>i.id===row.itemId)})).filter(x=>x.it&&!(x.it.kind==="medicine"&&!med(x.it.medicineId)));}
 function setInCart(g,s){const u=usableRows(g,s);return u.length>0&&u.every(x=>{const l=inCart(x.it.id);return l&&l.qty>=x.row.qty;});}
 async function applySet(g,s,fromView){
  const u=usableRows(g,s);
  if(!u.length){notify("This set has no usable items. Edit the set first.","warning",3600);return;}
  if(setInCart(g,s)&&!await confirmAction("Already in cart","“"+s.name+"” is already in your cart. Add it one more time? Quantities will double.","Add again"))return;
  for(const x of u)addToCart(g,x.it,x.row.qty);
  if(fromView)closeAppModal();
  notify(s.name+" added to cart ("+u.length+(u.length===1?" item":" items")+")","success",2600);render();
 }
 function setView(g,s){
  const box=modalShell();const u=s.items.map(row=>({row,it:g.items.find(i=>i.id===row.itemId)})).filter(x=>x.it);
  const list=document.createElement("div");list.className="st-setlist";
  for(const {row,it} of u){const rs=resolve(it);const r=document.createElement("div");r.className="st-setlist-row"+(rs.ok?"":" bad");r.innerHTML="<span>"+esc(rs.name)+(rs.ok?"":" <em>(medicine deleted)</em>")+"</span><b>× "+row.qty+"</b>";list.append(r);}
  if(!u.length){const n=document.createElement("p");n.className="st-none";n.textContent="This set is empty.";list.append(n);}
  box.append(list);
  const acts=document.createElement("div");acts.className="st-cart-actions";
  if(ctx.editMode())acts.append(btn("st-btn ghost",ico("edit")+"Edit / delete","",()=>setModal(g,s)));
  acts.append(btn("st-btn primary grow",ico("cart")+"Add set to cart","",()=>applySet(g,s,true)));
  box.append(acts);openAppModal(box,s.name,g.name+" · "+u.length+(u.length===1?" item":" items"),"sets");
 }
 function setRow(cur,s,opt){
  opt=opt||{};const card=document.createElement("article");card.className="st-set"+(opt.q!==undefined?" st-res":"");if(opt.q!==undefined)card.setAttribute("role","option");
  const n=s.items.length;const top=document.createElement("button");top.type="button";top.className="st-set-top";top.setAttribute("aria-label","Open set "+s.name);
  top.innerHTML="<b>"+(opt.q?mark(s.name,opt.q):esc(s.name))+"</b><small>"+n+(n===1?" item":" items")+(opt.showGroup?" · in "+esc(cur.name):"")+"</small>"+ico("chev");
  top.onclick=()=>setView(cur,s);card.append(top);
  const acts=document.createElement("div");acts.className="st-set-actions";
  const done=setInCart(cur,s);
  const add=btn("st-btn "+(done?"soft":"primary")+" sm",ico(done?"check":"cart")+(done?"Added":"Add set"),"Add set "+s.name+" to cart",()=>applySet(cur,s));add.dataset.fk="s"+s.id;add.dataset.main="1";acts.append(add);
  card.append(acts);return card;
 }

 // ---------- broken items (medicine deleted) ----------
 function brokenItems(){const out=[];if(!asArr(ctx.medicines()).length)return out;for(const g of groups)for(const it of g.items)if(it.kind==="medicine"&&!med(it.medicineId))out.push({g,it});return out;}
 let warned=false;
 function fixModal(){
  if(!needEdit())return;
  const list=brokenItems();if(!list.length){closeAppModal();render();return;}
  const box=modalShell();
  const p=document.createElement("p");p.className="st-note";p.textContent="These items were made from a medicine that is no longer in your medicine list. Choose what to do with each one.";box.append(p);
  const meds=asArr(ctx.medicines()).filter(m=>m&&m.id&&m.name).sort((a,b)=>String(a.name).localeCompare(String(b.name),undefined,{sensitivity:"base",numeric:true}));
  const rows=[];
  for(const {g,it} of list){
   const card=document.createElement("div");card.className="st-fix";
   card.innerHTML="<div class=\"st-fix-top\"><b>"+esc(it.name||"Medicine")+"</b><small>in "+esc(g.name)+"</small></div>";
   const sel=document.createElement("select");sel.className="st-fix-sel";
   [["","Choose…"],["replace","Use another medicine"],["custom","Keep as my own item"],["remove","Remove from group"]].forEach(([v,t])=>{const o=document.createElement("option");o.value=v;o.textContent=t;sel.append(o);});
   const rp=document.createElement("div");rp.className="st-fix-more hidden";
   const q=inp("search","","Search medicine");const ms=document.createElement("select");ms.size=4;ms.className="st-fix-list";
   const fill=()=>{const k=norm(q.value);ms.replaceChildren();meds.filter(m=>!k||norm(m.name).includes(k)).slice(0,60).forEach(m=>{const o=document.createElement("option");o.value=m.id;o.textContent=m.name;ms.append(o);});if(ms.options.length&&!ms.value)ms.selectedIndex=0;};q.oninput=fill;fill();rp.append(q,ms);
   const cp=document.createElement("div");cp.className="st-fix-more hidden";const price=inp("number","","Price (empty = ask each time)");price.min="0";price.step="any";cp.append(price);
   sel.onchange=()=>{rp.classList.toggle("hidden",sel.value!=="replace");cp.classList.toggle("hidden",sel.value!=="custom");};
   card.append(sel,rp,cp);box.append(card);rows.push({g,it,sel,ms,price});
  }
  const err=document.createElement("p");err.className="st-err";box.append(err);
  const save=btn("st-btn primary grow","Apply","",async()=>{
   const todo=rows.filter(r=>r.sel.value);if(!todo.length){err.textContent="Choose an action for at least one item.";return;}
   for(const r of todo)if(r.sel.value==="replace"&&!r.ms.value){err.textContent="Pick the medicine for “"+(r.it.name||"item")+"”.";return;}
   const touched=new Map();
   for(const r of todo){
    const gg=touched.get(r.g.id)||clean(groups.find(x=>x.id===r.g.id)||r.g);touched.set(r.g.id,gg);
    const i=gg.items.findIndex(x=>x.id===r.it.id);if(i<0)continue;const x=gg.items[i];
    if(r.sel.value==="replace"){const m=meds.find(y=>y.id===r.ms.value);if(m){x.kind="medicine";x.medicineId=m.id;x.name=m.name;x.unit=m.unit||x.unit||"";delete x.packId;}}
    else if(r.sel.value==="custom"){x.kind="custom";delete x.medicineId;delete x.packId;x.unit=x.unit||"Piece";const pv=Number(r.price.value);if(pv>0)x.price=pv;else delete x.price;}
    else{gg.items.splice(i,1);gg.sets.forEach(s2=>{s2.items=s2.items.filter(y=>y.itemId!==x.id);});}
   }
   for(const gg of touched.values())await persistGroup(normGroup(gg));
   closeAppModal();render();notify("Items updated","success",2400);
  });
  box.append(actionsRow(btn("st-btn ghost","Later","",()=>closeAppModal()),save));
  openAppModal(box,"Fix items","Some medicines were deleted","sets");
 }

 // ---------- page ----------
 function ico(name,cls){return svg(name,cls);}
 function btn(cls,html,label,fn){const b=document.createElement("button");b.type="button";b.className=cls;b.innerHTML=html;if(label)b.setAttribute("aria-label",label);b.onclick=fn;return b;}
 function render(){
  lastEdit=!!ctx.editMode();
  const r=root();if(!r){updateFab();return;}
  const keepFocus=document.activeElement&&r.contains(document.activeElement)?document.activeElement.dataset.fk:"";
  const g=active();if(g)activeId=g.id;
  r.replaceChildren();
  const edit=lastEdit;
  // header
  const head=document.createElement("div");head.className="st-head";
  head.innerHTML="<h3>Sets</h3>";
  r.append(head);
  const broken=brokenItems();
  if(broken.length){const w=document.createElement("div");w.className="st-alert";w.innerHTML=ico("warn")+"<div><b>"+broken.length+(broken.length===1?" item needs":" items need")+" attention</b><small>The medicine was deleted from your list, so it cannot go to the bill.</small></div>";w.append(btn("st-btn primary sm","Fix now","",fixModal));r.append(w);
   if(!warned&&pageOpen()){warned=true;notify(broken.length+(broken.length===1?" item uses":" items use")+" a deleted medicine. Tap Fix now.","warning",5200);}}
  if(!groups.length){r.append(emptyState(edit));updateFab();return;}
  // search bar (like Billing)
  const sbar=document.createElement("label");sbar.className="st-search st-gsearch";
  sbar.innerHTML=ico("search")+'<input type="search" placeholder="Search items or sets in all groups…" aria-label="Search items or sets" autocomplete="off" enterkeyhint="search"><button type="button" class="st-clear hidden" aria-label="Clear search">×</button>';
  const si=sbar.querySelector("input"),clr=sbar.querySelector(".st-clear");si.value=term;si.id="stSearch";si.dataset.fk="search";clr.classList.toggle("hidden",!term);
  const body=document.createElement("div");body.id="stBody";
  si.oninput=()=>{term=si.value;clr.classList.toggle("hidden",!term);searchIdx=-1;renderBody();};
  clr.onclick=()=>{term="";si.value="";clr.classList.add("hidden");searchIdx=-1;renderBody();si.focus();};
  si.onkeydown=searchKeys;
  r.append(sbar,body);
  renderBody();
  function renderBody(){
   body.replaceChildren();
   if(term.trim()){renderResults(body);updateFab();return;}
   // group chips
   const chips=document.createElement("div");chips.className="st-chips";chips.setAttribute("role","tablist");
   for(const x of sortedGroups()){
    const c=document.createElement("button");c.type="button";c.className="st-chip"+(x.id===activeId?" on":"");c.setAttribute("role","tab");c.setAttribute("aria-selected",x.id===activeId?"true":"false");c.dataset.fk="g"+x.id;
    c.style.setProperty("--gc",COLORS[x.color]);c.innerHTML='<span class="st-chip-ico">'+ico(x.icon)+'</span><span class="st-chip-name">'+esc(x.name)+'</span><em>'+x.items.length+'</em>';
    c.onclick=()=>{activeId=x.id;term="";render();};
    if(edit&&x.id===activeId){const w=document.createElement("span");w.className="st-chip-wrap";c.classList.add("haspen");const pen=btn("st-chip-pen",ico("edit"),"Edit or delete group "+x.name,()=>groupModal(x));w.append(c,pen);chips.append(w);}else chips.append(c);
   }
   if(edit){const c=document.createElement("button");c.type="button";c.className="st-chip st-add-chip";c.innerHTML="<span class=\"st-chip-ico\">"+ico("plus")+"</span><span class=\"st-chip-name\">New group</span>";c.onclick=()=>groupModal(null);chips.append(c);}
   body.append(chips);
   const cur=active();
   // ready sets
   const sec1=document.createElement("section");sec1.className="st-section";
   sec1.innerHTML='<div class="st-sec-title"><div><h4>Ready sets</h4></div></div>';
   if(edit)sec1.querySelector(".st-sec-title").append(btn("st-btn ghost sm",ico("plus")+"New set","New set",()=>setModal(cur,null)));
   const row=document.createElement("div");row.className="st-sets";
   for(const s of cur.sets)row.append(setRow(cur,s));
   if(!cur.sets.length){const none=document.createElement("p");none.className="st-none";none.textContent=edit?"No sets yet. A set is a saved bundle of items, like “Minor OT”.":"No sets in this group.";row.append(none);}
   sec1.append(row);body.append(sec1);
   // items
   const sec2=document.createElement("section");sec2.className="st-section";
   const top=document.createElement("div");top.className="st-sec-title";top.innerHTML="<div><h4>Items</h4></div>";
   if(edit)top.append(btn("st-btn ghost sm",ico("plus")+"Add item","Add item",()=>itemModal(cur,null)));
   sec2.append(top);
   const grid=document.createElement("div");grid.className="st-items";grid.id="stItems";sec2.append(grid);body.append(sec2);
   renderItems();
   updateFab();
  }
  if(keepFocus){const t=r.querySelector('[data-fk="'+CSS.escape(keepFocus)+'"]');if(t&&document.activeElement!==t)t.focus({preventScroll:true});}
 }
 function emptyState(edit){
  const d=document.createElement("div");d.className="st-empty";
  d.innerHTML='<div class="st-empty-ico">'+ico("cart")+'</div><h4>No groups yet</h4><p>A <b>group</b> is a list for one job, like <b>OT Requirement</b> or <b>Dressing</b>. Put the items you always need inside it. Later, tap the items (or a saved set) and send them to the bill in one go.</p>';
  const a=document.createElement("div");a.className="st-empty-actions";
  if(edit)a.append(btn("st-btn primary",ico("plus")+"Create your first group","",()=>groupModal(null)));
  else{const p=document.createElement("p");p.className="st-hint";p.textContent="Turn on Medicine Edit Mode in Settings, then come back here to create a group.";a.append(p);}
  d.append(a);return d;
 }
 const mark=(text,q)=>{const t=String(text||"");const k=String(q||"").trim();if(!k)return esc(t);const lo=t.toLowerCase(),kl=k.toLowerCase();let out="",pos=0,at;while((at=lo.indexOf(kl,pos))>=0&&kl){out+=esc(t.slice(pos,at))+"<mark>"+esc(t.slice(at,at+kl.length))+"</mark>";pos=at+kl.length;}return out+esc(t.slice(pos));};
 function itemRow(cur,it,opt){
  opt=opt||{};const edit=!!ctx.editMode();const rs=resolve(it,inCart(it.id));const line=inCart(it.id);
  const card=document.createElement("article");card.className="st-item"+(rs.ok?"":" bad")+(line?" in":"");card.setAttribute("role","option");
  const icon=document.createElement("div");icon.className="st-item-ico "+(it.kind==="medicine"?"med":"cus");
  if(rs.image){const im=document.createElement("img");im.src=rs.image;im.alt="";im.loading="lazy";icon.append(im);}else icon.innerHTML=ico(it.kind==="medicine"?"pill":"box");
  const info=document.createElement("div");info.className="st-item-info";
  const meta=!rs.ok?'<span class="st-bad">'+ico("warn")+esc(rs.why)+"</span>":(rs.custom&&rs.needsPrice?'<span class="st-ask">Price asked when used</span>':"<span>"+esc(rs.unit)+" · "+money(rs.price)+"</span>")+(rs.custom&&rs.ok?'<span class="st-tag">Custom</span>':"")+(opt.showGroup?'<span class="st-ingroup">in '+esc(cur.name)+"</span>":"");
  info.innerHTML="<b>"+mark(rs.name,opt.q)+"</b><small>"+meta+"</small>";
  card.append(icon,info);
  const act=document.createElement("div");act.className="st-item-act";
  if(rs.ok){
   if(line){
    const step=document.createElement("div");step.className="st-step";
    const mi=btn("st-sb",ico("minus"),"Decrease "+rs.name,()=>{setQty(it.id,line.qty-1);render();focusItem(it.id,"m");});mi.dataset.fk="m"+it.id;
    const q=document.createElement("span");q.className="st-q";q.textContent=line.qty;
    const pl=btn("st-sb",ico("plus"),"Increase "+rs.name,()=>{setQty(it.id,line.qty+1);render();focusItem(it.id,"p");});pl.dataset.fk="p"+it.id;pl.dataset.main="1";
    step.append(mi,q,pl);act.append(step);
   }else{const a=btn("st-add",ico("plus"),"Add "+rs.name+" to cart",()=>{addToCart(cur,it,it.qty);render();focusItem(it.id,"p");});a.dataset.fk="a"+it.id;a.dataset.main="1";act.append(a);}
  }
  if(edit&&!opt.showGroup){const e=btn("st-edit",ico("edit"),"Edit "+it.name,()=>itemModal(cur,it));e.dataset.fk="e"+it.id;act.append(e);}
  card.append(act);return card;
 }
 function renderItems(){
  const grid=$("stItems");const cur=active();if(!grid||!cur)return;grid.replaceChildren();
  const edit=!!ctx.editMode();
  for(const it of cur.items)grid.append(itemRow(cur,it));
  if(!cur.items.length){const none=document.createElement("p");none.className="st-none";none.textContent=edit?"No items yet. Tap Add item to pick from your medicines or type your own.":"This group has no items yet.";grid.append(none);}
 }
 // ---------- search (works like Billing search) ----------
 let searchIdx=-1;
 function searchOptions(){return [...(root()?.querySelectorAll("#stBody .st-res")||[])];}
 function paintActive(){const o=searchOptions();o.forEach((x,i)=>{x.classList.toggle("keyboard-active",i===searchIdx);x.setAttribute("aria-selected",String(i===searchIdx));});if(o[searchIdx])o[searchIdx].scrollIntoView({block:"nearest"});}
 function searchKeys(e){
  const o=searchOptions();
  if(e.key==="Escape"){if(term){e.preventDefault();term="";searchIdx=-1;render();setTimeout(()=>$("stSearch")?.focus(),0);}return;}
  if(!["ArrowDown","ArrowUp","Enter"].includes(e.key)||!o.length)return;
  e.preventDefault();
  if(e.key==="Enter"){const row=o[searchIdx<0?0:searchIdx];const b=row?.querySelector("[data-main]");if(b){b.click();term="";searchIdx=-1;render();setTimeout(()=>{const f=$("stSearch");if(f){f.focus();f.select();}},40);}return;}
  const step=e.key==="ArrowDown"?1:-1;searchIdx=searchIdx<0?(step>0?0:o.length-1):(searchIdx+step+o.length)%o.length;paintActive();
 }
 function renderResults(body){
  const q=norm(term),raw=term.trim();const list=document.createElement("div");list.className="st-results";list.setAttribute("role","listbox");
  const sets=[],items=[];
  for(const g of sortedGroups()){
   for(const s of g.sets)if(norm(s.name).includes(q))sets.push({g,s});
   for(const it of g.items){const rs=resolve(it);const m=it.kind==="medicine"?med(it.medicineId):null;const hay=norm((it.name||"")+" "+(rs.name||"")+" "+asArr(m&&m.tags).join(" "));if(hay.includes(q))items.push({g,it});}
  }
  if(sets.length){const h=document.createElement("h4");h.className="st-res-h";h.textContent="Ready sets";list.append(h);
   for(const {g,s} of sets)list.append(setRow(g,s,{showGroup:true,q:raw}));}
  if(items.length){const h=document.createElement("h4");h.className="st-res-h";h.textContent="Items";list.append(h);
   for(const {g,it} of items){const row=itemRow(g,it,{showGroup:true,q:raw});row.classList.add("st-res");list.append(row);}}
  if(!sets.length&&!items.length){const e=document.createElement("div");e.className="st-none st-nores";e.textContent="Nothing found for “"+raw+"”.";list.append(e);}
  body.append(list);paintActive();
 }
 // type anywhere on the Sets page to search (like Billing)
 document.addEventListener("keydown",e=>{
  if(!pageOpen())return;const modal=$("appModal");if(modal&&!modal.classList.contains("hidden"))return;
  if(e.key.length!==1||e.ctrlKey||e.metaKey||e.altKey)return;
  const t=e.target;if(t?.isContentEditable||t instanceof HTMLInputElement||t instanceof HTMLTextAreaElement||t instanceof HTMLSelectElement)return;
  if(t instanceof HTMLButtonElement&&e.key===" ")return;
  const f=$("stSearch");if(!f)return;e.preventDefault();f.focus();f.setRangeText(e.key,f.selectionStart??f.value.length,f.selectionEnd??f.value.length,"end");f.dispatchEvent(new Event("input",{bubbles:true}));
 });
 function focusItem(id,k){const t=root()?.querySelector('[data-fk="'+k+id+'"]')||root()?.querySelector('[data-fk="a'+id+'"]');if(t)t.focus({preventScroll:true});}

 // ---------- floating cart button ----------
 function ensureFab(){
  if(fab)return fab;
  fab=document.createElement("button");fab.type="button";fab.id="setsCartFab";fab.className="st-fab hidden";fab.setAttribute("aria-label","Open cart");
  let sx=0,sy=0,ox=0,oy=0,drag=false,down=false,moved=false;
  const M=12,topMin=()=>64,botMax=()=>window.innerHeight-(window.innerWidth<=760?74:12)-fab.offsetHeight;
  const place=(side,y)=>{y=Math.max(topMin(),Math.min(botMax(),y));fab.style.top=y+"px";fab.style.bottom="auto";if(side==="left"){fab.style.left=M+"px";fab.style.right="auto";}else{fab.style.right=M+"px";fab.style.left="auto";}fab.dataset.side=side;fab.dataset.y=String(y);};
  const saved=()=>{try{const v=JSON.parse(localStorage.getItem("stFabPos")||"null");return v&&(v.side==="left"||v.side==="right")&&Number.isFinite(v.y)?v:null;}catch{return null;}};
  fab.__apply=()=>{const v=saved();if(v)place(v.side,v.y);else{fab.style.top="auto";fab.style.left="auto";fab.style.right=M+"px";fab.style.bottom=(window.innerWidth<=760?"calc(82px + env(safe-area-inset-bottom))":"26px");delete fab.dataset.side;}};
  fab.addEventListener("pointerdown",e=>{if(e.button!==undefined&&e.button!==0)return;down=true;moved=false;sx=e.clientX;sy=e.clientY;const r=fab.getBoundingClientRect();ox=r.left;oy=r.top;try{fab.setPointerCapture(e.pointerId);}catch{}});
  fab.addEventListener("pointermove",e=>{if(!down)return;const dx=e.clientX-sx,dy=e.clientY-sy;if(!drag&&Math.hypot(dx,dy)<7)return;drag=true;moved=true;fab.classList.add("drag");const x=Math.max(0,Math.min(window.innerWidth-fab.offsetWidth,ox+dx)),y=Math.max(topMin(),Math.min(botMax(),oy+dy));fab.style.left=x+"px";fab.style.right="auto";fab.style.top=y+"px";fab.style.bottom="auto";});
  const end=e=>{if(!down)return;down=false;try{fab.releasePointerCapture(e.pointerId);}catch{}if(!drag)return;drag=false;fab.classList.remove("drag");const r=fab.getBoundingClientRect();const side=(r.left+r.width/2)<window.innerWidth/2?"left":"right";place(side,r.top);try{localStorage.setItem("stFabPos",JSON.stringify({side,y:Number(fab.dataset.y)}));}catch{}};
  fab.addEventListener("pointerup",end);fab.addEventListener("pointercancel",end);
  fab.addEventListener("click",e=>{if(moved){moved=false;e.preventDefault();e.stopPropagation();return;}openCart();});
  window.addEventListener("resize",()=>fab.__apply());
  document.body.append(fab);fab.__apply();return fab;
 }
 function refreshFab(){updateFab();}
 function updateFab(){
  const f=ensureFab();const n=cartCount();const show=!!uid&&pageOpen();
  f.classList.toggle("hidden",!show);
  if(show&&f.__apply)f.__apply();
  f.innerHTML=ico("cart")+'<span class="st-fab-text">Cart</span><b class="st-fab-count'+(n?"":" zero")+'">'+n+"</b>";
  f.classList.toggle("has",n>0);
 }

 // ---------- cart modal ----------
 const pkg={on:false,name:""};
 function openCart(){
  const box=document.createElement("div");box.className="st-cart";
  const paint=()=>{
   box.replaceChildren();
   const lines=cart.map(l=>({l,f:findItem(l.itemId)})).filter(x=>x.f);
   if(!lines.length){
    box.innerHTML='<div class="st-empty small"><div class="st-empty-ico">'+ico("cart")+"</div><h4>Cart is empty</h4><p>Tap items or a ready set to fill it.</p></div>";
    const c=btn("st-btn primary full","Browse items","",()=>closeAppModal());box.append(c);return;
   }
   const list=document.createElement("div");list.className="st-cart-list";
   let total=0,missingPrice=0,bad=0;
   for(const {l,f} of lines){
    const rs=resolve(f.it,l);const row=document.createElement("div");row.className="st-cl"+(rs.ok?"":" bad");
    const lineTotal=rs.ok?rs.price*l.qty:0;if(rs.ok&&rs.price>0)total+=lineTotal;if(rs.ok&&rs.custom&&rs.needsPrice)missingPrice++;if(!rs.ok)bad++;
    const nm=document.createElement("div");nm.className="st-cl-name";
    nm.innerHTML="<b>"+esc(rs.name)+"</b><small>"+(rs.ok?esc(rs.unit)+(rs.price>0?" · "+money(rs.price):""):esc(rs.why))+'<span class="st-from"> · '+esc(f.g.name)+"</span></small>";
    row.append(nm);
    if(rs.ok&&rs.multi){
     const sel=document.createElement("select");sel.className="st-pack";sel.setAttribute("aria-label","Packing for "+rs.m.name);
     rs.packs.forEach(p=>{const o=document.createElement("option");o.value=p.id;o.textContent=(p.name||"Packing")+" · "+money(p.price);if(rs.pack&&p.id===rs.pack.id)o.selected=true;sel.append(o);});
     sel.onchange=()=>{l.packId=sel.value;saveCart();paint();};row.append(sel);
    }
    if(rs.ok&&rs.custom&&rs.needsPrice){
     const pi=document.createElement("input");pi.type="number";pi.min="0";pi.step="any";pi.placeholder="Price";pi.className="st-price"+(l._warn?" warn":"");pi.setAttribute("aria-label","Price for "+rs.name);
     pi.onchange=()=>{const v=Number(pi.value);if(v>0){l.price=v;saveCart();}paint();};row.append(pi);
    }
    const step=document.createElement("div");step.className="st-step";
    step.append(btn("st-sb",ico("minus"),"Decrease",()=>{setQty(l.itemId,l.qty-1);paint();render();}));
    const q=document.createElement("input");q.type="number";q.min="1";q.step="1";q.value=l.qty;q.className="st-qin";q.setAttribute("aria-label","Quantity of "+rs.name);
    q.onchange=()=>{setQty(l.itemId,Math.max(1,Math.floor(Number(q.value))||1));paint();render();};step.append(q);
    step.append(btn("st-sb",ico("plus"),"Increase",()=>{setQty(l.itemId,l.qty+1);paint();render();}));
    row.append(step);
    row.append(btn("st-x",ico("trash"),"Remove "+rs.name,()=>{setQty(l.itemId,0);paint();render();}));
    list.append(row);
   }
   box.append(list);
   const foot=document.createElement("div");foot.className="st-cart-foot";
   const sum=document.createElement("div");sum.className="st-total";sum.innerHTML="<span>"+cartCount()+" pcs · "+lines.length+" items</span><b>"+(total>0?money(total):"—")+"</b>";
   foot.append(sum);
   if(missingPrice||bad){const w=document.createElement("p");w.className="st-warnline";w.innerHTML=ico("warn")+esc(bad?"Remove items marked red to continue.":missingPrice+" custom item"+(missingPrice>1?"s need":" needs")+" a price.");foot.append(w);}
   const pk=document.createElement("div");pk.className="st-pkg"+(pkg.on?" on":"");
   const pl=document.createElement("label");pl.className="st-switch";const pc=document.createElement("input");pc.type="checkbox";pc.checked=pkg.on;
   pl.innerHTML='<span class="st-sw-track"><i></i></span><span class="st-sw-text"><b>Package patient</b><small>Free bill, stock still goes out</small></span>';pl.prepend(pc);
   const pn=document.createElement("input");pn.type="text";pn.maxLength=60;pn.placeholder="Package name, e.g. Operation Package";pn.value=pkg.name;pn.className="st-pkg-name"+(pkg.on?"":" hidden");pn.setAttribute("aria-label","Package name");
   pc.onchange=()=>{pkg.on=pc.checked;pk.classList.toggle("on",pkg.on);pn.classList.toggle("hidden",!pkg.on);if(pkg.on)pn.focus();};pn.oninput=()=>{pkg.name=pn.value;};
   pk.append(pl,pn);foot.append(pk);
   const acts=document.createElement("div");acts.className="st-cart-actions";
   acts.append(btn("st-btn ghost","Clear","",async()=>{if(await confirmAction("Clear cart","Remove everything from the cart?","Clear cart")){cart=[];saveCart();paint();render();closeAppModal();}}));
   const oneGroup=new Set(lines.map(x=>x.f.g.id)).size===1;
   if(ctx.editMode()&&oneGroup)acts.append(btn("st-btn ghost",ico("check")+"Save as set","",()=>{const g=lines[0].f.g;setModal(g,null,lines.map(x=>({itemId:x.l.itemId,qty:x.l.qty})));}));
   const go=btn("st-btn primary grow",ico("check")+"Add to bill","",()=>sendToBill(lines,pkg.on?{packageName:pkg.name.trim()||"Package"}:undefined));
   go.disabled=!!(missingPrice||bad);acts.append(go);foot.append(acts);box.append(foot);
  };
  paint();openAppModal(box,"Cart","","sets");
 }
 function sendToBill(lines,opts){
  const out=[];
  for(const {l,f} of lines){
   const rs=resolve(f.it,l);if(!rs.ok||!(rs.price>0)){notify("Check prices in the cart first.","warning");return;}
   if(f.it.kind==="medicine")out.push({kind:"medicine",id:rs.m.id,packId:rs.multi&&rs.pack?rs.pack.id:"",name:rs.name,unit:rs.unit,qty:l.qty,price:rs.price,roundingAllowed:rs.m.roundingAllowed===true});
   else out.push({kind:"custom",name:rs.name,unit:rs.unit,qty:l.qty,price:rs.price});
  }
  const n=ctx.addLinesToBill(out,opts);pkg.on=false;pkg.name="";
  cart=[];saveCart();closeAppModal();render();
  notify(n+" item"+(n===1?"":"s")+" added to the bill","success",3200);
 }

 // ---------- modals (editing) ----------
 function modalShell(){const box=document.createElement("div");box.className="st-form";return box;}
 function field(label,input,hint){const l=document.createElement("label");l.className="st-field";const s=document.createElement("span");s.textContent=label;l.append(s,input);if(hint){const h=document.createElement("small");h.textContent=hint;l.append(h);}return l;}
 function inp(type,val,ph){const i=document.createElement("input");i.type=type;if(val!==undefined&&val!==null)i.value=val;if(ph)i.placeholder=ph;i.autocomplete="off";return i;}
 function actionsRow(...b){const a=document.createElement("div");a.className="st-form-actions";a.append(...b);return a;}
 function groupModal(g){
  if(!needEdit())return;
  const nu=!g;const d=g?clean(g):{id:uid8(),name:"",color:groups.length%COLORS.length,icon:"box",order:groups.length,items:[],sets:[]};
  const box=modalShell();const name=inp("text",d.name,"e.g. OT Requirement");name.maxLength=60;box.append(field("Group name",name));
  const cw=document.createElement("div");cw.className="st-swatches";COLORS.forEach((c,i)=>{const b=document.createElement("button");b.type="button";b.className="st-sw"+(i===d.color?" on":"");b.style.background=c;b.setAttribute("aria-label","Colour "+(i+1));b.onclick=()=>{d.color=i;cw.querySelectorAll(".st-sw").forEach((x,j)=>x.classList.toggle("on",j===i));};cw.append(b);});
  const cf=document.createElement("div");cf.className="st-field";cf.innerHTML="<span>Colour</span>";cf.append(cw);box.append(cf);
  const iw=document.createElement("div");iw.className="st-icons";GROUP_ICONS.forEach(n=>{const b=document.createElement("button");b.type="button";b.className="st-ic"+(n===d.icon?" on":"");b.innerHTML=ico(n);b.setAttribute("aria-label","Icon "+n);b.onclick=()=>{d.icon=n;iw.querySelectorAll(".st-ic").forEach(x=>x.classList.remove("on"));b.classList.add("on");};iw.append(b);});
  const iff=document.createElement("div");iff.className="st-field";iff.innerHTML="<span>Icon</span>";iff.append(iw);box.append(iff);
  const err=document.createElement("p");err.className="st-err";box.append(err);
  const save=btn("st-btn primary grow","Save group","",async()=>{const n=name.value.trim();if(!n){err.textContent="Give the group a name.";name.focus();return;}if(groups.some(x=>x.id!==d.id&&x.name.toLowerCase()===n.toLowerCase())){err.textContent="A group with this name already exists.";name.focus();return;}d.name=n;await persistGroup(normGroup(d));activeId=d.id;closeAppModal();render();notify("Group saved","success",2200);});
  const cancel=btn("st-btn ghost","Cancel","",()=>closeAppModal());
  const acts=[cancel];
  if(!nu)acts.unshift(btn("st-btn danger",ico("trash")+"Delete","",async()=>{if(await confirmAction("Delete group","Delete \""+g.name+"\" with its "+g.items.length+" items and "+g.sets.length+" sets? This cannot be undone.","Delete group")){await removeGroup(g);closeAppModal();render();notify("Group deleted","success",2200);}}));
  acts.push(save);box.append(actionsRow(...acts));
  name.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();save.click();}});
  openAppModal(box,nu?"New group":"Edit group",nu?"":g.name,"sets");setTimeout(()=>name.focus(),30);
 }
 function itemModal(g,it,opts){
  if(!needEdit())return;
  const nu=!it;
  const box=modalShell();
  if(!nu&&it.kind==="medicine"){
   const d=clean(it);const rs=resolve(it);
   const info=document.createElement("p");info.className="st-note";info.innerHTML="<b>"+esc(rs.name)+"</b><br>"+(rs.ok?"Name and price follow the medicine list automatically.":esc(rs.why));box.append(info);
   const q=inp("number",d.qty);q.min="1";q.step="1";box.append(field("Default quantity",q,"Used when you tap the item or add a set."));
   let packSel=null;
   if(rs.ok&&rs.packs.length>1){packSel=document.createElement("select");const o0=document.createElement("option");o0.value="";o0.textContent="Main packing";packSel.append(o0);rs.packs.forEach(p=>{const o=document.createElement("option");o.value=p.id;o.textContent=(p.name||"Packing")+" · "+money(p.price);if(d.packId===p.id)o.selected=true;packSel.append(o);});box.append(field("Preferred packing",packSel));}
   const save=btn("st-btn primary grow","Save","",async()=>{d.qty=Math.max(1,Math.floor(Number(q.value))||1);if(packSel){if(packSel.value)d.packId=packSel.value;else delete d.packId;}const gg=clean(g);gg.items=gg.items.map(x=>x.id===d.id?d:x);await persistGroup(normGroup(gg));closeAppModal();render();});
   box.append(actionsRow(removeBtn(g,it),btn("st-btn ghost","Cancel","",()=>closeAppModal()),save));
   openAppModal(box,"Edit item",g.name,"sets");setTimeout(()=>q.focus(),30);return;
  }
  if(!nu){ // custom edit
   const d=clean(it);const name=inp("text",d.name);name.maxLength=60;const unit=unitSelect(d.unit);const price=inp("number",d.price||"","Ask when used");price.min="0";price.step="any";const q=inp("number",d.qty);q.min="1";q.step="1";
   box.append(field("Item name",name));const two=document.createElement("div");two.className="st-two";two.append(field("Unit",unit),field("Price (Rs.)",price,"Leave empty to ask each time"));box.append(two);box.append(field("Default quantity",q));
   const err=document.createElement("p");err.className="st-err";box.append(err);
   const save=btn("st-btn primary grow","Save","",async()=>{const n=name.value.trim();if(!n){err.textContent="Give the item a name.";name.focus();return;}d.name=n;d.unit=unit.value;const pv=Number(price.value);if(pv>0)d.price=pv;else delete d.price;d.qty=Math.max(1,Math.floor(Number(q.value))||1);const gg=clean(g);gg.items=gg.items.map(x=>x.id===d.id?d:x);await persistGroup(normGroup(gg));closeAppModal();render();});
   box.append(actionsRow(removeBtn(g,it),btn("st-btn ghost","Cancel","",()=>closeAppModal()),save));
   openAppModal(box,"Edit custom item",g.name,"sets");setTimeout(()=>name.focus(),30);return;
  }
  // new item: tabs
  const tabs=document.createElement("div");tabs.className="st-tabs";const t1=document.createElement("button"),t2=document.createElement("button");t1.type=t2.type="button";t1.textContent="From medicines";t2.textContent="Custom item";tabs.append(t1,t2);box.append(tabs);
  const p1=document.createElement("div"),p2=document.createElement("div");box.append(p1,p2);
  const show=n=>{t1.classList.toggle("on",n===1);t2.classList.toggle("on",n===2);p1.classList.toggle("hidden",n!==1);p2.classList.toggle("hidden",n!==2);};
  t1.onclick=()=>{show(1);search.focus();};t2.onclick=()=>{show(2);cname.focus();};
  // tab 1
  const search=inp("search","","Search medicines");search.setAttribute("aria-label","Search medicines");p1.append(search);
  const picked=new Map();const listEl=document.createElement("div");listEl.className="st-pick";p1.append(listEl);
  const count=document.createElement("p");count.className="st-note";p1.append(count);
  const have=new Set(g.items.filter(i=>i.kind==="medicine").map(i=>i.medicineId));
  const paint=()=>{
   listEl.replaceChildren();const q=norm(search.value);
   const all=asArr(ctx.medicines()).filter(m=>m&&m.id&&m.name&&(!q||norm(m.name+" "+asArr(m.tags).join(" ")).includes(q))).sort((a,b)=>String(a.name).localeCompare(String(b.name),undefined,{sensitivity:"base",numeric:true})).slice(0,80);
   for(const m of all){
    const row=document.createElement("label");row.className="st-pick-row"+(have.has(m.id)?" off":"");
    const cb=document.createElement("input");cb.type="checkbox";cb.checked=picked.has(m.id)||have.has(m.id);cb.disabled=have.has(m.id);
    cb.onchange=()=>{if(cb.checked)picked.set(m.id,m);else picked.delete(m.id);count.textContent=picked.size?picked.size+" selected":"";};
    const t=document.createElement("span");t.innerHTML="<b>"+mark(m.name,search.value)+"</b><small>"+(have.has(m.id)?"Already in this group":esc(m.unit||"")+" · "+money(m.price??m.tabletPrice))+"</small>";
    row.append(cb,t);listEl.append(row);
   }
   if(!all.length){const n=document.createElement("p");n.className="st-none";n.textContent="No medicines found.";listEl.append(n);}
  };
  let pIdx=-1;
  const rowsOf=()=>[...listEl.querySelectorAll(".st-pick-row:not(.off)")];
  const pAct=()=>{const r=rowsOf();r.forEach((x,i)=>x.classList.toggle("keyboard-active",i===pIdx));if(r[pIdx])r[pIdx].scrollIntoView({block:"nearest"});};
  search.oninput=()=>{pIdx=-1;paint();};
  search.onkeydown=e=>{const r=rowsOf();if(!["ArrowDown","ArrowUp","Enter"].includes(e.key)||!r.length)return;e.preventDefault();
   if(e.key==="Enter"){const row=r[pIdx<0?0:pIdx];const c=row.querySelector("input");c.checked=!c.checked;c.onchange();if(c.checked){search.value="";pIdx=-1;paint();search.focus();}return;}
   const st=e.key==="ArrowDown"?1:-1;pIdx=pIdx<0?(st>0?0:r.length-1):(pIdx+st+r.length)%r.length;pAct();};
  paint();
  const add1=btn("st-btn primary grow","Add selected","",async()=>{if(!picked.size){count.textContent="Tick at least one medicine.";return;}const gg=clean(g);for(const m of picked.values())gg.items.push({id:uid8(),kind:"medicine",medicineId:m.id,name:m.name,unit:m.unit||"",qty:1});const added=[];for(const x of gg.items.slice(gg.items.length-picked.size))added.push(x);await persistGroup(normGroup(gg));closeAppModal();render();if(opts&&opts.onAdded){const fresh=groups.find(x=>x.id===g.id)||g;opts.onAdded(fresh,added);return;}notify(picked.size+" item"+(picked.size>1?"s":"")+" added to "+g.name,"success",2600);});
  p1.append(actionsRow(btn("st-btn ghost","Cancel","",()=>closeAppModal()),add1));
  // tab 2
  const cname=inp("text","","e.g. Cotton roll");cname.maxLength=60;const cunit=unitSelect("Piece");const cprice=inp("number","","Ask when used");cprice.min="0";cprice.step="any";const cq=inp("number",1);cq.min="1";cq.step="1";
  const others=new Map();for(const og of groups){if(og.id===g.id)continue;for(const x of og.items){if(x.kind!=="custom")continue;const k=norm(x.name);if(!k||others.has(k)||g.items.some(y=>y.kind==="custom"&&norm(y.name)===k))continue;others.set(k,x);}}
  if(others.size){const rw=document.createElement("div");rw.className="st-reuse";rw.innerHTML="<span>Already used in other groups. Tap to reuse:</span>";const cw=document.createElement("div");cw.className="st-reuse-chips";
   for(const x of others.values()){const c=document.createElement("button");c.type="button";c.className="st-reuse-chip";c.textContent=x.name;c.onclick=()=>{cname.value=x.name;if(x.unit&&[...cunit.options].some(o=>o.value===x.unit))cunit.value=x.unit;cprice.value=x.price>0?x.price:"";cq.value=x.qty||1;cerr.textContent="";};cw.append(c);}
   rw.append(cw);p2.append(rw);}
  p2.append(field("Item name",cname));const two=document.createElement("div");two.className="st-two";two.append(field("Unit",cunit),field("Price",cprice),field("Qty",cq));p2.append(two);const hp=document.createElement("p");hp.className="st-note";hp.textContent="Leave price empty to type it each time you use the item.";p2.append(hp);
  const cerr=document.createElement("p");cerr.className="st-err";p2.append(cerr);
  const add2=btn("st-btn primary grow","Add custom item","",async()=>{const n=cname.value.trim();if(!n){cerr.textContent="Give the item a name.";cname.focus();return;}const gg=clean(g);if(gg.items.some(x=>x.kind==="custom"&&norm(x.name)===norm(n))){cerr.textContent="This group already has an item with that name.";return;}const o={id:uid8(),kind:"custom",name:n,unit:cunit.value,qty:Math.max(1,Math.floor(Number(cq.value))||1)};const pv=Number(cprice.value);if(pv>0)o.price=pv;gg.items.push(o);await persistGroup(normGroup(gg));closeAppModal();render();if(opts&&opts.onAdded){const fresh=groups.find(x=>x.id===g.id)||g;opts.onAdded(fresh,[o]);return;}notify("Item added to "+g.name,"success",2400);});
  p2.append(actionsRow(btn("st-btn ghost","Cancel","",()=>closeAppModal()),add2));
  cname.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();add2.click();}});
  const startTab=opts&&opts.tab===2?2:1;show(startTab);openAppModal(box,"Add item",g.name,"sets");setTimeout(()=>(startTab===2?cname:search).focus(),30);
 }
 function unitSelect(cur){const s=document.createElement("select");const list=UNITS.includes(cur)||!cur?UNITS:[cur,...UNITS];list.forEach(u=>{const o=document.createElement("option");o.value=u;o.textContent=u;if(u===(cur||"Piece"))o.selected=true;s.append(o);});return s;}
 function removeBtn(g,it){return btn("st-btn danger",ico("trash")+"Remove","",async()=>{if(!await confirmAction("Remove item","Remove \""+(it.name||resolve(it).name)+"\" from "+g.name+"? It is also taken out of this group's sets.","Remove item"))return;const gg=clean(g);gg.items=gg.items.filter(x=>x.id!==it.id);gg.sets.forEach(s=>{s.items=s.items.filter(x=>x.itemId!==it.id);});cart=cart.filter(l=>l.itemId!==it.id);saveCart();await persistGroup(normGroup(gg));closeAppModal();render();});}
 function setModal(g,s,preset,draftName){
  if(!needEdit())return;
  const nu=!s;const d=s?clean(s):{id:uid8(),name:"",items:preset||[]};
  if(s&&preset)d.items=preset;if(draftName!==undefined&&draftName!==null)d.name=draftName;
  const box=modalShell();const name=inp("text",d.name,"e.g. Burn dressing");name.maxLength=60;box.append(field("Set name",name));
  const hint=document.createElement("p");hint.className="st-note";hint.textContent=g.items.length?"Tick the items in this set and set how many of each.":"This group has no items yet. Add the first ones below.";box.append(hint);
  const list=document.createElement("div");list.className="st-pick";box.append(list);
  const rows=[];
  for(const it of g.items){
   const cur=d.items.find(x=>x.itemId===it.id);const rs=resolve(it);
   const row=document.createElement("div");row.className="st-pick-row"+(rs.ok?"":" off");
   const cb=document.createElement("input");cb.type="checkbox";cb.checked=!!cur;cb.disabled=!rs.ok;cb.setAttribute("aria-label","Include "+rs.name);
   const t=document.createElement("span");t.innerHTML="<b>"+esc(rs.name)+"</b><small>"+(rs.ok?esc(rs.unit):esc(rs.why))+"</small>";
   const q=inp("number",cur?cur.qty:it.qty);q.min="1";q.step="1";q.className="st-qin";q.setAttribute("aria-label","Quantity of "+rs.name);q.disabled=!cb.checked;
   cb.onchange=()=>{q.disabled=!cb.checked;if(cb.checked)q.focus();};
   row.append(cb,t,q);list.append(row);rows.push({it,cb,q});
  }
  const chosenNow=()=>rows.filter(r=>r.cb.checked).map(r=>({itemId:r.it.id,qty:Math.max(1,Math.floor(Number(r.q.value))||1)}));
  const addRow=document.createElement("div");addRow.className="st-addrow";addRow.innerHTML="<span>Item not in the list?</span>";
  const back=(fresh,added)=>setModal(fresh,s,[...chosenNow(),...added.map(i=>({itemId:i.id,qty:i.qty||1}))],name.value);
  addRow.append(btn("st-btn ghost sm",ico("plus")+"From medicines","",()=>itemModal(g,null,{onAdded:back,tab:1})),btn("st-btn ghost sm",ico("plus")+"Custom item","",()=>itemModal(g,null,{onAdded:back,tab:2})));
  box.append(addRow);
  const err=document.createElement("p");err.className="st-err";box.append(err);
  const save=btn("st-btn primary grow","Save set","",async()=>{const n=name.value.trim();if(!n){err.textContent="Give the set a name.";name.focus();return;}const chosen=rows.filter(r=>r.cb.checked).map(r=>({itemId:r.it.id,qty:Math.max(1,Math.floor(Number(r.q.value))||1)}));if(!chosen.length){err.textContent="Tick at least one item.";return;}
   if(g.sets.some(x=>x.id!==d.id&&x.name.toLowerCase()===n.toLowerCase())){err.textContent="A set with this name already exists in this group.";name.focus();return;}
   const gg=clean(g);const rec={id:d.id,name:n,items:chosen};const i=gg.sets.findIndex(x=>x.id===d.id);if(i<0)gg.sets.push(rec);else gg.sets[i]=rec;await persistGroup(normGroup(gg));closeAppModal();render();notify("Set saved","success",2200);});
  const acts=[btn("st-btn ghost","Cancel","",()=>closeAppModal()),save];
  if(!nu)acts.unshift(btn("st-btn danger",ico("trash")+"Delete","",async()=>{if(await confirmAction("Delete set","Delete the set \""+s.name+"\"? The items stay in the group.","Delete set")){const gg=clean(g);gg.sets=gg.sets.filter(x=>x.id!==s.id);await persistGroup(normGroup(gg));closeAppModal();render();}}));
  box.append(actionsRow(...acts));
  openAppModal(box,nu?"New set":"Edit set",g.name,"sets");setTimeout(()=>name.focus(),30);
 }

 // ---------- backup ----------
 const exportData=()=>clean(groups);
 async function restore(rows){
  let n=0;
  for(const r of asArr(rows)){if(!r||!r.id||!r.name)continue;await persistGroup(normGroup(r));n++;}
  render();return n;
 }
 return {start,stop,render,exportData,restore,count:()=>groups.length};
}
