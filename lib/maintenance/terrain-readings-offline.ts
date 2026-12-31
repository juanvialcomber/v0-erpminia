import type { TerrainInput } from './terrain-readings.mjs';
const DATABASE='motil-terrain-readings-v1';
const STORE='pending';
type Pending = TerrainInput & {localId:string};
async function openDatabase():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DATABASE,1);
    req.onupgradeneeded=()=>{
      const store=req.result.createObjectStore(STORE,{keyPath:'localId'});
      store.createIndex('scope','scope');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
    req.onblocked=()=>reject(Error('Almacenamiento local ocupado.'));
  });
}
async function write(action:(store:IDBObjectStore)=>void){
  const db=await openDatabase();
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error);
      tx.onerror=()=>reject(tx.error);
      action(tx.objectStore(STORE));
    });
  } finally {db.close();}
}
export async function putPending(input:TerrainInput){
  await write(store=>store.add({...input,localId:`${input.scope}:${input.id}`}));
}
export async function listPending(scope:string):Promise<Pending[]>{
  const db=await openDatabase();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readonly');
      const req=tx.objectStore(STORE).index('scope').getAll(IDBKeyRange.only(scope));
      req.onsuccess=()=>resolve((req.result as Pending[]).sort((a,b)=>a.capturedAt.localeCompare(b.capturedAt)));
      req.onerror=()=>reject(req.error);
      tx.onabort=()=>reject(tx.error);
    });
  } finally {db.close();}
}
export async function removeAcknowledged(scope:string,id:string){
  await write(store=>store.delete(`${scope}:${id}`));
}
