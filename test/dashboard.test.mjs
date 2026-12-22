import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { ROOT, readDashboard, readCourses, mergeImport, parseImport, writeJsonAtomic, dashboardPath } from '../src/store.mjs';
import { acceptWebhook, processNextEvent, syncArccos, normalizeWebhook } from '../src/arccos.mjs';
import { normalizeCourse } from '../src/opengolf.mjs';
import { publicDashboardData } from '../src/public.mjs';

async function testData() {
  try { return {state:await readDashboard(),open:await readCourses()}; }
  catch(error) {
    if(error.code!=='ENOENT') throw error;
    // A public checkout includes the sanitized snapshot but not the private source files.
    const html=await readFile(join(ROOT,'docs','index.html'),'utf8');
    const state=JSON.parse(html.match(/<script type="application\/json" id="roadData">([\s\S]*?)<\/script>/)[1]);
    return {state,open:state.openGolf};
  }
}

test('verified snapshot has complete recorded range group counts and outdoor rounds', async () => {
  const {state,open}=await testData();
  assert.ok(state.rounds.length >= 45);
  assert.ok(state.rounds.filter(round => round.holes === 18).length >= 38);
  assert.ok(state.rounds.reduce((total, round) => total + round.holes, 0) >= 736);
  assert.ok(state.clubs.length > 0);
  assert.ok(state.handicapHistory.some(row=>row.index===7.8));
  assert.ok(Number.isFinite(state.trackman.virtualHandicap));
  assert.equal(state.trackman.rangeSessions.find(report=>report.date==='2026-12-11').groups.reduce((total, group) => total + group.shots, 0), 55);
  assert.equal(state.trackman.shotReports.find(report=>report.date==='2026-10-18').clubs.reduce((total, club) => total + club.shots.length, 0), 26);
  assert.ok(Object.keys(open.matches).length >= 22);
  assert.ok(Object.values(open.matches).filter(id => open.courses[id].scorecard.length).length >= 21);
  assert.equal(open.courses[open.matches['Village Links of Glen Ellyn']].scorecard[4].yardages.white, 350);
});

test('round, handicap and shot imports are idempotent and preserve explicit units', async () => {
  const {state}=await testData();
  const csv = 'Date,Course,Holes,Score,Vs Par,Arccos ID\n2026-12-19,Test links,18,78,6,fixture-1';
  const input = parseImport(csv, 'rounds.csv');
  const first = mergeImport(state, input);
  assert.equal(first.added, 1);
  const same = mergeImport(first.state, input);
  assert.equal(same.added, 0);
  assert.equal(same.revised, 0);
  const edited = mergeImport(same.state, { rounds: [{ ...input.rounds[0], score: 79, vsPar: 7 }] });
  assert.equal(edited.revised, 1);
  assert.equal(edited.state.rounds.length, state.rounds.length+1);
  const handicap = parseImport('Date,Handicap Index\n2026-12-19,7.6', 'ghin.csv');
  const ghin = mergeImport(state, handicap);
  assert.ok(ghin.state.handicapHistory.some(row=>row.date==='2026-12-19'&&row.index===7.6));
  assert.equal(mergeImport(ghin.state, handicap).added, 0);
  const shots = parseImport('Club,Carry (m),Total (m),Club Speed (m/s)\nDriver,225,250,46', 'session.csv', { trackmanDate: '2026-12-19' });
  assert.equal(shots.trackmanShots[0].carryYards, 246.06);
  assert.equal(shots.trackmanShots[0].clubSpeedMph, 102.9);
  const tm = mergeImport(state, shots);
  assert.equal(tm.added, 1);
  assert.equal(mergeImport(tm.state, shots).added, 0);
  assert.throws(() => parseImport('Club,Carry\nDriver,225','session.csv',{trackmanDate:'2026-12-19'}), /units are unclear/);
  const score = parseImport('Date,Course,Holes,Adjusted Gross Score,Score Differential\n2026-12-19,"Test, Links",18,78,6.3','scores.csv');
  assert.ok(mergeImport(state,score).state.ghinScores.some(row=>row.course==='Test, Links'));
});

test('TrackMan inbox filenames supply explicit date and units, and session IDs support repeated exports', async () => {
  const {state}=await testData();
  const file= 'TrackMan_2026-12-20_yards_mph.csv';
  const named=parseImport('Club,Carry,Total,Club Speed,Side\nDriver,245,275,103,4',file).trackmanShots[0];
  assert.equal(named.date,'2026-12-20');
  assert.equal(named.carryYards,245);
  assert.equal(named.clubSpeedMph,103);
  assert.equal(named.sideYards,4);
  const headers='Session ID,Shot ID,Date,Club,Carry (yd)\n';
  const first=parseImport(headers+'session-fixture,shot-a,2026-12-20,7 Iron,165','trackman.csv');
  const second=parseImport(headers+'session-fixture,shot-a,2026-12-20,7 Iron,165\nsession-fixture,shot-b,2026-12-20,7 Iron,167','trackman.csv');
  assert.equal(second.trackmanShots[0].id,first.trackmanShots[0].id);
  const initial=mergeImport(state,first);
  const update=mergeImport(initial.state,second);
  assert.equal(update.added,1);
  assert.equal(update.revised,0);
});

test('TrackMan partial back-nine cards retain the real hole numbers and calculate scoring from their own records', async () => {
  const {state,open}=await testData();
  state.trackman.virtualRounds=[{
    date:'2026-12-19',course:'Back nine fixture',tee:'White',holesPlayed:3,
    holeNumbers:[10,11,12],pars:[4,4,3],scores:[4,8,4],yardages:[400,350,170],
    score:16,netScore:15,virtualHandicapBefore:4.6,scorecardHandicap:3,courseHandicap:5,
    privateSessionId:'private-fixture'
  }];
  const snapshot=publicDashboardData(state,open);
  assert.deepEqual(snapshot.trackman.virtualRounds[0].holeNumbers,[10,11,12]);
  assert.equal(snapshot.trackman.virtualRounds[0].scorecardHandicap,3);
  assert.equal(snapshot.trackman.virtualRounds[0].privateSessionId,undefined);
  const main={innerHTML:'',addEventListener(){}};
  const elements={roadData:{textContent:JSON.stringify(snapshot)},main,breadcrumb:{},'connection-indicator':{classList:{toggle(){}}}};
  const document={getElementById:id=>elements[id],querySelectorAll:()=>[],addEventListener(){}};
  runInNewContext(await readFile(join(ROOT,'src','dashboard.js'),'utf8'),{
    document,location:{protocol:'https:',hash:'#practice'},window:{addEventListener(){}}
  });
  assert.match(main.innerHTML,/title="Hole 10, par 4"/);
  assert.match(main.innerHTML,/title="Hole 11, par 4"/);
  assert.doesNotMatch(main.innerHTML,/title="Hole 1, par/);
  assert.match(main.innerHTML,/Holes 10, 11, 12 16 \(\+5\)/);
  assert.match(main.innerHTML,/The other 2 holes totaled \+1\./);
});

test('ambiguous scorecard hole counts are withheld', () => {
  const course = normalizeCourse({ id:'fixture', course_name:'Test', holes:2, holes_data:[{number:1,par:4,yardages:{white:400}}] });
  assert.equal(course.scorecard.length, 0);
  assert.match(course.qualityNote, /requires a verified scorecard/);
});

test('approved API sync and completed-round events update a temporary dashboard using mock responses', async () => {
  const dir = await mkdtemp(join(tmpdir(),'road-to-4-'));
  try {
    const {state:initial}=await testData();
    await writeJsonAtomic(dashboardPath(dir), initial);
    const env = { ARCCOS_USER_ID:'test-user', ARCCOS_ACCESS_TOKEN:'test-only-token' };
    const round = {roundId:12345,userId:'test-user',startTime:'2026-12-19T15:00:00Z',endTime:'2026-12-19T16:00:00Z',totalScore:5,numberOfHoles:1,courseId:42,courseVersion:1,courseName:'Fixture Course',tee:{teeId:1,teeName:'White'}};
    const incomplete={...round,roundId:99,endTime:null};
    let rounds=[round,incomplete];
    let statsRequests=0;
    const fetcher=async input=>{
      const url = new URL(input);
      if(url.pathname.endsWith('/rounds')) return Response.json({results:rounds,paging:{limit:100,offset:0}});
      if(url.pathname.endsWith('/stats')) {
        statsRequests++;
        assert.equal(url.searchParams.get('goalHandicap'),'-4');
        return Response.json({goalHandicap:-4,stats:{overall:{numberOfShots:4},putt:{numberOfShots:2},driving:{hitFairways:{successes:1,chances:1}},approach:{greensInRegulation:{successes:0,chances:1}},short:{upAndDown:{successes:0,chances:1}}}});
      }
      if(url.pathname.endsWith('/clubs')) return Response.json({results:[],paging:{limit:100,offset:0}});
      if(url.pathname.endsWith('/12345')) return Response.json({...round,holes:[{mensPar:4,womensPar:4,shots:[
        {startTerrain:'tee',numberOfPenalties:1},{startTerrain:'fairway',numberOfPenalties:0},{startTerrain:'green',numberOfPenalties:0},{startTerrain:'green',numberOfPenalties:0}
      ]}]});
      throw new Error('Unexpected fixture URL');
    };
    const first=await syncArccos({env,dir,fetcher});
    assert.equal(first.added,1);
    assert.equal(first.state.rounds[0].vsPar,1);
    assert.deepEqual(first.state.roundDetails['12345'].holeScores,[5]);
    assert.equal(first.state.roundDetails['12345'].penalties,1);
    assert.equal(first.state.rounds[0].sg,null);
    const again=await syncArccos({env,dir,fetcher});
    assert.equal(again.added,0);
    assert.equal(statsRequests,1);
    assert.equal(normalizeWebhook({eventType:'patchRound',eventBody:{userId:'test-user',roundId:12345,isEnded:false}}),null);
    const event={eventId:'patch-test',eventVersion:1,eventType:'patchRound',eventBody:{userId:'test-user',roundId:12345,isEnded:true}};
    assert.equal((await acceptWebhook(event,{env,dir})).accepted,true);
    assert.equal((await acceptWebhook(event,{env,dir})).duplicate,true);
    assert.equal(await processNextEvent({env,dir,fetcher}),true);
    assert.equal(statsRequests,2);
    assert.equal(await processNextEvent({env,dir,fetcher}),false);
    rounds=[incomplete];
    assert.equal((await acceptWebhook({eventId:'delete-test',eventType:'deleteRound',eventBody:{userId:'test-user',roundId:12345}},{env,dir})).accepted,true);
    await processNextEvent({env,dir,fetcher});
    assert.ok((await readDashboard(dir)).rounds.find(item=>item.arccosId==='12345').removedAt);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('public snapshot omits provider IDs, access details, removed rounds and extra private fields', async () => {
  const {state:initial,open:openInitial}=await testData();
  const state=structuredClone(initial),open=structuredClone(openInitial);
  state.profile.email='private-fixture@example.com';
  state.rounds[0].arccosId='private-round-fixture';
  state.rounds[0].sourceFingerprint='private-fingerprint-fixture';
  state.roundDetails['private-round-fixture']={score:82,putts:30,gps:'private-gps-fixture'};
  state.sync.accessRequest={status:'support_review',date:'2026-12-19',recipient:'private-fixture@example.com',threadId:'private-thread-fixture'};
  open.lookupConsent={approved:true,privateNote:'private-consent-fixture'};
  state.trackman.importedShots=[{id:'private-shot-fixture',sessionId:'private-session-fixture',date:'2026-12-19',club:'Driver',carryYards:240,secret:'private-extra-fixture'}];
  state.trackman.virtualHandicapStatus='last_valid_revision';
  state.trackman.excludedActivities=[{date:'2026-12-20',course:'private-excluded-fixture',reason:'private-exclusion-reason-fixture'}];
  state.rounds.push({...state.rounds[0],course:'private-removed-fixture',removedAt:'2026-12-19T00:00:00Z'});
  const result=publicDashboardData(state,open,{configured:false,secret:'private-key-fixture'});
  assert.equal(result.publicSnapshot,true);
  assert.equal(result.rounds[0].publicId,'round-1');
  assert.equal(result.roundDetails['round-1'].putts,30);
  assert.equal(result.trackman.importedShots[0].sessionId,'session-1');
  assert.equal(result.trackman.virtualHandicapStatus,'last_valid_revision');
  assert.equal(result.trackman.excludedActivities,undefined);
  assert.equal(result.sync.accessRequest.status,'support_review');
  assert.equal(result.rounds.length,state.rounds.filter(round=>!round.removedAt).length);
  assert.doesNotMatch(JSON.stringify(result),/private-.*?-fixture|private-fixture@example\.com|"arccosId"|"threadId"|"lookupConsent"|"sourceFingerprint"/);
  assert.deepEqual(publicDashboardData(state,open,{configured:false,secret:'private-key-fixture'}),result);
  state.sync.accessRequest.status='export_requested';
  state.sync.accessRequest.sentMessageId='private-sent-fixture';
  const exportSnapshot=publicDashboardData(state,open,{configured:false});
  assert.equal(exportSnapshot.sync.accessRequest.status,'export_requested');
  assert.match(exportSnapshot.sync.message,/Identity verification is pending/);
  assert.equal(exportSnapshot.sync.accessRequest.sentMessageId,undefined);
});
