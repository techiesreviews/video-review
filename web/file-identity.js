import {fileSha256,readInTime} from './sha256.js';

// A cached hash belongs to one verified handle snapshot. Reading its current metadata is mandatory on every lookup;
// a stored File object cannot tell us whether the file on disk changed.
export function createFileIdentityCache({hash=fileSha256,onCheck=()=>{},load=async()=>null,save=async()=>{}}={}){
  const verified=new Map(),stamp=file=>JSON.stringify([file.name,file.size,file.lastModified]);
  return {
    async read(id,handle){
      const file=await readInTime(handle.getFile()),version=stamp(file);let known=verified.get(id);
      if(!known)try{known=await load(id);}catch{} // A missing or unreadable cache only costs a fresh full hash.
      if(known&&known.version===version&&await handle.isSameEntry(known.handle)){verified.set(id,known);return {file,fingerprint:known.fingerprint};}
      onCheck(file);const fingerprint=await hash(file),after=await readInTime(handle.getFile());
      if(stamp(after)!==version)throw Error('The file changed while it was being checked. Choose it again.');
      const record={handle,version,fingerprint};verified.set(id,record);
      try{await save(id,record);}catch{} // Storage may be full or block handles; this visit still keeps its verified hash.
      return {file,fingerprint};
    },
  };
}
