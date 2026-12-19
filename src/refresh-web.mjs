import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ROOT, dashboardPath, importFileContents, readDashboard, withDataLock, writeJsonAtomic } from './store.mjs';
import { arccosStatus, syncArccos } from './arccos.mjs';
import { discoverNewCourses } from './opengolf.mjs';
import { buildDashboard } from './build.mjs';
import { buildPublicDashboard } from './public.mjs';

const execFileAsync=promisify(execFile);
const repository='https://github.com/rcpunjabi/road-to-4.git';
const publishedFiles=['docs/index.html','docs/.nojekyll'];
const publicationCommit='Publish Road to 4 performance snapshot';

async function git(args, { network=false }={}) {
  const credentials=network?['-c','credential.helper=','-c','credential.helper=!gh auth git-credential']:[];
  const result=await execFileAsync('git',[...credentials,...args],{cwd:ROOT,windowsHide:true,timeout:120000,maxBuffer:1024*1024,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  return result.stdout.trim();
}

async function importInboxFiles(dir) {
  const inbox=join(dir,'inbox'), archive=join(dir,'imported');
  await Promise.all([mkdir(inbox,{recursive:true}),mkdir(archive,{recursive:true})]);
  let imported=0;
  let roundsChanged=false;
  const errors=[];
  for (const entry of await readdir(inbox,{withFileTypes:true})) {
    if(!entry.isFile() || !/\.(csv|json)$/i.test(entry.name)) continue;
    const filename=join(inbox,entry.name);
    try {
      const details=await stat(filename);
      if(Date.now()-details.mtimeMs<5000) continue;
      const result=await importFileContents(await readFile(filename,'utf8'),entry.name,dir);
      await rename(filename,join(archive,`${Date.now()}-${randomUUID().slice(0,8)}-${entry.name}`));
      imported++;
      roundsChanged ||= Boolean(result.summary.rounds);
    } catch(error) {
      if(error.code==='ENOENT') continue; // The running local watcher may have archived it first.
      errors.push(`${entry.name}: ${error.message}`);
    }
  }
  return {imported,roundsChanged,errors};
}

async function refreshSources(dir=DATA_DIR) {
  const result=await importInboxFiles(dir);
  let roundSync=false;
  const connection=await arccosStatus(process.env,dir);
  if(connection.configured) {
    try {
      const updated=await syncArccos({dir});
      roundSync=true;
      console.log(updated.state.sync.message);
    } catch(error) {
      result.errors.push(`Arccos: ${error.message}`);
      await withDataLock(async()=>{
        const state=await readDashboard(dir);
        state.sync.status='error';
        state.sync.message=error.message;
        state.sync.lastAttempt=new Date().toISOString();
        await writeJsonAtomic(dashboardPath(dir),state);
      },dir);
    }
  } else {
    console.log('Arccos API approval or connection is pending. Existing verified outdoor data is available.');
  }
  if(result.roundsChanged || roundSync) {
    try { await discoverNewCourses(dir); }
    catch(error) { result.errors.push(`OpenGolf: ${error.message}`); }
  }
  await buildDashboard(dir);
  return result;
}

async function publishFiles() {
  const remote=await git(['remote','get-url','origin']);
  if(remote!==repository && remote!==repository.replace(/\.git$/,'')) throw new Error('The configured Git remote does not match the dedicated Road to 4 repository.');
  if(await git(['branch','--show-current'])!=='main') throw new Error('Switch the Road to 4 checkout to its main branch before publishing.');
  await git(['fetch','origin','main'],{network:true});
  const [localAhead,remoteAhead]=(await git(['rev-list','--left-right','--count','HEAD...origin/main'])).split(/\s+/).map(Number);
  if(remoteAhead) throw new Error('GitHub has newer commits. Reconcile the Road to 4 checkout before publishing.');
  if(localAhead) {
    const pendingCommits=(await git(['log','--format=%s','origin/main..HEAD'])).split('\n');
    const changed=(await git(['diff','--name-only','origin/main','HEAD'])).split('\n').filter(Boolean);
    if(pendingCommits.some(subject=>subject!==publicationCommit) || changed.some(path=>!publishedFiles.includes(path))) {
      throw new Error('The checkout contains unpublished commits outside the web snapshot. Review them before publishing.');
    }
  }
  const staged=(await git(['diff','--cached','--name-only'])).split('\n').filter(Boolean);
  if(staged.some(path=>!publishedFiles.includes(path))) throw new Error('Other staged changes are present. Finish those before automated publication.');
  const changed=await git(['status','--porcelain','--',...publishedFiles]);
  if(changed) {
    await git(['add','--',...publishedFiles]);
    await git(['commit','--only','-m',publicationCommit,'--',...publishedFiles]);
  }
  if(changed || localAhead) {
    await git(['push','origin','HEAD:refs/heads/main'],{network:true});
    console.log('Updated the public Road to 4 GitHub Pages snapshot.');
    return true;
  }
  console.log('No changes to the web snapshot. GitHub Pages remains current with the saved data.');
  return false;
}

export async function refreshWeb({dir=DATA_DIR,publish=true,skipSources=false}={}) {
  const lockPath=join(dir,'.private','web-publish.lock');
  await mkdir(join(dir,'.private'),{recursive:true});
  let lock;
  try { lock=await open(lockPath,'wx'); }
  catch(error) {
    if(error.code==='EEXIST') throw new Error('Another Road to 4 web update is in progress.');
    throw error;
  }
  try {
    await lock.writeFile(`${process.pid}\n`);
    const result=skipSources?{imported:0,errors:[]}:await refreshSources(dir);
    await buildPublicDashboard(dir);
    const published=publish?await publishFiles():false;
    console.log(`Processed ${result.imported} inbox files. ${result.errors.length} source or import warnings.`);
    for(const error of result.errors) console.warn(error);
    return {published,...result};
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const result=await refreshWeb({publish:!process.argv.includes('--local-only'),skipSources:process.argv.includes('--publish-only')});
    if(result.errors.length) process.exitCode=2;
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
