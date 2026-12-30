import {resolve} from 'node:path';
import {Database} from './database.js';
import {loadConfig} from './config.js';
import {AssetStorage} from './assets.js';
import {auditAssets,backupAssets,restoreAssets,purgeAssetQuarantine} from './asset-maintenance.js';

const [command,path]=process.argv.slice(2);
if(!['audit','quarantine','backup','restore','purge-preview','purge'].includes(command??''))throw new Error('Usage: asset-maintenance-cli audit | quarantine | purge-preview | purge | backup NEW_DIRECTORY | restore BACKUP_DIRECTORY');
if(process.env.ASSET_MAINTENANCE_CONFIRM!=='all-writers-stopped')throw new Error('Stop all writers and set ASSET_MAINTENANCE_CONFIRM=all-writers-stopped.');
if(command==='purge'&&process.env.ASSET_PURGE_CONFIRM!=='delete-aged-unregistered-quarantine')throw new Error('Purge requires ASSET_PURGE_CONFIRM=delete-aged-unregistered-quarantine.');
const config=loadConfig();
if(config.dataDir==='memory://'&&!config.databaseUrl)throw new Error('Maintenance requires persistent database.');
if(!config.assetDir)throw new Error('Explicit ASSET_DATA_DIR required.');
if((command==='backup'||command==='restore')&&!path)throw new Error('Backup directory required.');
const store=await AssetStorage.acquire(resolve(config.assetDir));
const db=new Database(config);
try{
  await db.open();
  if(command==='backup')console.log(JSON.stringify({assetCount:(await backupAssets(db,store,resolve(path!))).assets.length},null,2));
  else if(command==='restore')console.log(JSON.stringify({restored:await restoreAssets(db,store,resolve(path!))},null,2));
  else if(command==='purge'||command==='purge-preview')console.log(JSON.stringify(await purgeAssetQuarantine(db,store,command==='purge'),null,2));
  else console.log(JSON.stringify(await auditAssets(db,store,command==='quarantine'),null,2));
}finally{try{await db.close();}finally{await store.close();}}
