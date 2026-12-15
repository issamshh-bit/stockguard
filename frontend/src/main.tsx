import {StrictMode,useEffect,useRef,useState} from 'react';
import type {FormEvent,ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

type User={username:string;role:'MANAGER'|'OPERATOR'};
type Product={id:number|string;sku:string;name:string;available:number};
type Reservation={id:number|string;productId:number|string;sku:string;quantity:number;status:string;expiresAt:string;createdAt:string};
type Movement={id:number|string;productId:number|string;sku:string;type:string;quantity:number;actor:string;createdAt:string};
type Csrf={headerName:string;token:string};
type Snapshot={products:Product[];reservations:Reservation[];movements:Movement[]};
type Section='products'|'reservations'|'movements';
const sections:Record<Section,string>={products:'Catalogue',reservations:'Réservations',movements:'Mouvements'};
const statuses:Record<string,string>={PENDING:'En attente',ACTIVE:'En attente',CONFIRMED:'Confirmée',CANCELLED:'Annulée',CANCELED:'Annulée',EXPIRED:'Expirée',REPLENISH:'Réapprovisionnement',REPLENISHED:'Réapprovisionnement',CREATED:'Création',RESERVED:'Réservation',RELEASED:'Libération'};
const lowStockMax=5;
const normalize=(text:string)=>text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('fr-FR').trim();
const active=(r:Reservation)=>['PENDING','ACTIVE'].includes(r.status);
const date=(v:string)=>{const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'});};
const empty:Snapshot={products:[],reservations:[],movements:[]};
class ApiError extends Error{constructor(public status:number,message:string){super(message);}}
async function api<T>(url:string,options:RequestInit={}):Promise<T>{
  const response=await fetch('/api'+url,{...options,credentials:'same-origin',headers:{Accept:'application/json',...options.headers}});
  if(!response.ok){
    let detail='';
    try{const parsed=await response.json();if(typeof parsed.detail==='string')detail=parsed.detail;}catch{/* non-JSON error */}
    throw new ApiError(response.status,detail||({401:'Session ou identifiants invalides.',403:'Tu n’as pas accès à cette action.',409:'Conflit : le stock ou la réservation a changé.',400:'Vérifie les informations saisies.'} as Record<number,string>)[response.status]||'Service indisponible. Réessaie dans un instant.');
  }
  if(response.status===204||response.headers.get('content-length')==='0')return undefined as T;
  const text=await response.text();
  return text?JSON.parse(text) as T:undefined as T;
}
async function mutate(url:string,body?:Record<string,unknown>|URLSearchParams){
  const csrf=await api<Csrf>('/csrf');
  const headers:Record<string,string>={[csrf.headerName]:csrf.token};
  if(body)headers['Content-Type']=body instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json';
  return api(url,{method:'POST',headers,body:body instanceof URLSearchParams?body:body?JSON.stringify(body):undefined});
}
function explain(e:unknown){return e instanceof Error?e.message:'Une erreur est survenue.';}

function App(){
 const [user,setUser]=useState<User|null>(null),[checking,setChecking]=useState(true),[data,setData]=useState(empty);
 const [section,setSection]=useState<Section>('products'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [chosen,setChosen]=useState<Product|null>(null);
 const [query,setQuery]=useState(''),[lowOnly,setLowOnly]=useState(false);
 const [movementProduct,setMovementProduct]=useState('');
 const [filteredMoves,setFilteredMoves]=useState<{id:string;snapshot:Movement[];rows?:Movement[];error?:string}|null>(null);
 useEffect(()=>{
   if(!user||section!=='movements'||!movementProduct)return;
   const ctrl=new AbortController();
   api<Movement[]>('/movements?productId='+encodeURIComponent(movementProduct),{signal:ctrl.signal})
     .then(rows=>{if(!ctrl.signal.aborted)setFilteredMoves({id:movementProduct,snapshot:data.movements,rows});})
     .catch(e=>{if(!ctrl.signal.aborted)setFilteredMoves({id:movementProduct,snapshot:data.movements,error:explain(e)});});
   return ()=>ctrl.abort();
 },[user,section,movementProduct,data.movements]);
 const movementResult=filteredMoves?.id===movementProduct&&filteredMoves.snapshot===data.movements?filteredMoves:null;
 const movementHeading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(section==='movements')movementHeading.current?.focus();},[section]);
 async function load(){
   const [products,reservations,movements]=await Promise.all([api<Product[]>('/products'),api<Reservation[]>('/reservations'),api<Movement[]>('/movements')]);
   setData({products,reservations,movements});
 }
 useEffect(()=>{let mounted=true;api<User>('/me').then(async u=>{if(mounted){setUser(u);await load();}}).catch(e=>{if(mounted&&!(e instanceof ApiError&&e.status===401))setError(explain(e));}).finally(()=>{if(mounted)setChecking(false);});return()=>{mounted=false;};},[]);
 async function action(fn:()=>Promise<unknown>,message='',refresh=true){
   setBusy(true);setError('');setNotice('');
   try{await fn();if(refresh)await load();setNotice(message);}
   catch(e){setError(explain(e));if(user&&e instanceof ApiError&&e.status===401){setUser(null);setData(empty);setChosen(null);setMovementProduct('');setFilteredMoves(null);}else if(refresh&&e instanceof ApiError&&e.status===409){await load().catch(()=>undefined);}}
   finally{setBusy(false);}
 }
 function login(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);void action(async()=>{await mutate('/login',new URLSearchParams({username:String(f.get('username')??''),password:String(f.get('password')??'')}));setUser(await api<User>('/me'));await load();},'',false);}
 function create(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=e.currentTarget;const f=new FormData(form);void action(async()=>{await mutate('/products',{sku:String(f.get('sku')).trim(),name:String(f.get('name')).trim(),quantity:Number(f.get('quantity'))});form.reset();},'Produit ajouté.');}
 function quantity(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!chosen)return;const p=chosen;const q=Number(new FormData(e.currentTarget).get('quantity'));void action(async()=>{if(user?.role==='MANAGER')await mutate('/products/'+p.id+'/replenish',{quantity:q});else await mutate('/reservations',{productId:p.id,quantity:q});setChosen(null);},user?.role==='MANAGER'?'Stock réapprovisionné.':'Réservation créée.');}
 const terms=normalize(query).split(/\s+/).filter(Boolean);
 const visibleProducts=data.products.filter(p=>(!lowOnly||p.available<=lowStockMax)&&terms.every(term=>normalize(p.sku+' '+p.name).includes(term)));
 const isFiltering=terms.length>0||lowOnly;
 const manager=user?.role==='MANAGER';
 if(checking)return <main className="login"><p role="status">Connexion à StockGuard…</p></main>;
 if(!user)return <main className="login"><div className="login-shell"><aside className="login-plate" aria-hidden="true"><span>SG / Fiche 01</span><svg viewBox="0 0 340 220" fill="none" xmlns="http://www.w3.org/2000/svg"><g stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round"><path d="M37 67 166 105 297 67 166 21 37 67v99l129 39 131-39V67M166 105v100M99 48l129 41v39l-25 8v-39L73 56"/><path d="M57 124v28m5-26v28m6-26v29m9-26v29m5-27v27m8-25v29m9-26v27m6-26v29m8-27v29m5-27v28m10-25v29"/><path opacity=".5" strokeDasharray="3 5" d="M12 67h24m264 0h24M12 166h23m264 0h25M19 69v95m298-95v95"/></g><path d="M261 155h13m-6.5-6.5v13" stroke="#edaf8e" strokeWidth="2"/></svg><p>Inventaire / Réservation / Traçabilité</p></aside><section className="login-card"><mark>STOCK<span>GUARD</span></mark><p className="eyebrow">ESPACE DE TRAVAIL</p><h1>Connexion</h1><p className="muted">Consulte ton stock et gère tes réservations.</p><form onSubmit={login}><label>Identifiant<input name="username" autoComplete="username" required/></label><label>Mot de passe<input name="password" type="password" autoComplete="current-password" required/></label><button disabled={busy}>{busy?'Connexion…':'Se connecter'}</button></form>{error&&<p role="alert" className="error">{error}</p>}</section></div></main>;
 return <><header className="top"><div className="wrap"><mark>STOCK<span>GUARD</span></mark><div className="identity"><span>{user.username} · {manager?'Gestionnaire':'Opérateur'}</span><button className="quiet" disabled={busy} onClick={()=>void action(async()=>{await mutate('/logout');setUser(null);setData(empty);setChosen(null);setSection('products');setQuery('');setLowOnly(false);setMovementProduct('');setFilteredMoves(null);},'',false)}>Déconnexion</button></div></div></header>
 <main className="wrap"><div className="hero"><p className="eyebrow">PILOTAGE DES STOCKS</p><h1>Tableau de bord</h1><p className="muted">Les quantités affichées proviennent du serveur.</p></div>
 <div className="stats"><Stat label="Références" n={data.products.length}/><Stat label="Unités disponibles" n={data.products.reduce((n,p)=>n+p.available,0)}/><Stat label="Réservations en attente" n={data.reservations.filter(active).length}/></div>
 <nav aria-label="Sections du tableau">{(Object.keys(sections) as Section[]).map((s,i)=><button key={s} aria-current={section===s?'page':undefined} className={section===s?'selected':'quiet'} onClick={()=>{setSection(s);setChosen(null);}}><span className="nav-index" aria-hidden="true">0{i+1}</span>{sections[s]}</button>)}<button className="quiet refresh" disabled={busy} onClick={()=>void action(()=>Promise.resolve(),'Données actualisées.')}>Actualiser</button></nav>
 {error&&<p className="error" role="alert">{error}</p>}{notice&&<p className="notice" role="status">{notice}</p>}
 {section==='products'&&<><section className="panel catalog-panel"><h2>Catalogue</h2><div className="catalog-tools">
 <label>Rechercher un produit<input type="search" value={query} placeholder="Nom ou référence (SKU)" onChange={e=>{setQuery(e.currentTarget.value);setChosen(null);}}/></label>
 <label className="catalog-stock"><input type="checkbox" checked={lowOnly} onChange={e=>{setLowOnly(e.currentTarget.checked);setChosen(null);}}/>Stock faible (0 à {lowStockMax})</label>
 {isFiltering&&<button type="button" className="quiet" onClick={()=>{setQuery('');setLowOnly(false);setChosen(null);}}>Effacer les filtres</button>}
 </div>
 <p className="catalog-count muted" role="status">{visibleProducts.length} sur {data.products.length} références affichées</p>
 <Table emptyMessage={isFiltering?"Aucun produit ne correspond aux filtres.":undefined} headers={['Référence','Produit','Disponible','Action']} rows={visibleProducts.map(p=>[<button type="button" className="sku-link" aria-label={'Voir les mouvements de '+p.sku} onClick={()=>{setMovementProduct(String(p.id));setSection('movements');setChosen(null);}}>{p.sku}</button>,p.name,<strong>{p.available}</strong>,<button disabled={busy||(!manager&&p.available<1)} onClick={()=>{setChosen(p);setError('');setNotice('');}}>{manager?'Réapprovisionner':'Réserver'}</button>])}/>
 {chosen&&<form className="inline" key={chosen.id} onSubmit={quantity}><label>Quantité pour {chosen.name}<input type="number" name="quantity" min="1" defaultValue="1" max={manager?undefined:data.products.find(p=>p.id===chosen.id)?.available??chosen.available} required/></label><button disabled={busy}>{manager?'Ajouter au stock':'Confirmer la réservation'}</button><button type="button" className="quiet" onClick={()=>setChosen(null)}>Fermer</button></form>}</section>
 {manager&&<section className="panel"><h2>Nouveau produit</h2><form className="inline" onSubmit={create}><label>Référence (SKU)<input name="sku" maxLength={64} required/></label><label>Nom du produit<input name="name" maxLength={120} required/></label><label>Stock initial<input name="quantity" type="number" min="0" defaultValue="0" required/></label><button disabled={busy}>Créer le produit</button></form></section>}</>}
 {section==='reservations'&&<section className="panel"><h2>Réservations</h2><Table headers={['Référence','Quantité','Statut','Créée','Expire','Actions']} rows={data.reservations.map(r=>[r.sku,r.quantity,<span className="badge" data-status={r.status}>{statuses[r.status]??r.status}</span>,date(r.createdAt),date(r.expiresAt),!manager&&active(r)?<div className="row-actions"><button disabled={busy} onClick={()=>void action(()=>mutate('/reservations/'+r.id+'/confirm'),'Réservation confirmée.')}>Confirmer</button><button className="quiet" disabled={busy} onClick={()=>void action(()=>mutate('/reservations/'+r.id+'/cancel'),'Réservation annulée.')}>Annuler</button></div>:'—'])}/></section>}
 {section==='movements'&&<section className="panel"><h2 tabIndex={-1} ref={movementHeading}>Historique des mouvements</h2>
 <div className="catalog-tools"><label>Filtrer par produit<select value={movementProduct} onChange={e=>setMovementProduct(e.currentTarget.value)}>
 <option value="">Tous les produits</option>{data.products.map(p=><option key={p.id} value={String(p.id)}>{p.sku} · {p.name}</option>)}
 </select></label>{movementProduct&&<button type="button" className="quiet" onClick={()=>setMovementProduct('')}>Tous les mouvements</button>}</div>
 <p className="catalog-count muted">Jusqu’à 250 mouvements les plus récents pour cette vue.</p>
 {movementProduct&&!movementResult?<p role="status">Chargement des mouvements…</p>:movementProduct&&movementResult?.error?<p role="alert" className="error">{movementResult.error}</p>:
 <Table emptyMessage={movementProduct?'Aucun mouvement pour ce produit.':undefined} headers={['Référence','Mouvement','Quantité','Auteur','Date']} rows={(movementProduct?movementResult?.rows??[]:data.movements).map(m=>[m.sku,statuses[m.type]??m.type,m.quantity,m.actor,date(m.createdAt)])}/>}
 </section>}
 </main></>;
}
function Stat({label,n}:{label:string;n:number}){return <div className="stat"><strong>{n}</strong><span>{label}</span></div>;}
function Table({headers,rows,emptyMessage}:{headers:string[];rows:ReactNode[][];emptyMessage?:string}){if(!rows.length)return <p className="muted empty">{emptyMessage??"Aucun élément pour le moment."}</p>;return <div className="scroll"><table><thead><tr>{headers.map(x=><th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>;}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
