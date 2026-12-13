import {fileSha256} from './sha256.js';

// A cached hash belongs to one verified handle snapshot. Reading its current metadata is mandatory on every lookup;
// a stored File object cannot tell us whether the file on disk changed.
export function createFileIdentityCache({hash=fileSha256,onCheck=()=>{}}={}){
  const verified=new Map(),stamp=file=>JSON.stringify([file.name,file.size,file.lastModified]);
  return {
    async read(id,handle){
      const file=await handle.getFile(),version=stamp(file),known=verified.get(id);
      if(known&&known.version===version&&await handle.isSameEntry(known.handle))return {file,fingerprint:known.fingerprint};
      onCheck(file);const fingerprint=await hash(file),after=await handle.getFile();
      if(stamp(after)!==version)throw Error('The file changed while it was being checked. Choose it again.');
      verified.set(id,{handle,version,fingerprint});return {file,fingerprint};
    },
  };
}
