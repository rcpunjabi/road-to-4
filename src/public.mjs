import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ROOT, readDashboard, readCourses } from './store.mjs';
import { arccosStatus } from './arccos.mjs';
import { writeDashboard } from './build.mjs';

const pick = (record, fields) => Object.fromEntries(fields.filter(field => Object.hasOwn(record || {}, field)).map(field => [field, record[field]]));
const recordMap = (rows, fields) => (rows || []).map(row => pick(row,fields));
const facets = value => pick(value,['driving','approach','shortGame','putting']);

function publicRoundDetail(detail) {
  const result=pick(detail,['score','putts','shots','penalties','temperatureF','windMph','windDirection','durationMinutes','holeScores','holePars','holePutts','girHoles']);
  for (const name of ['fairways','gir','upAndDown']) {
    if (detail?.[name]) result[name]=pick(detail[name],['made','chances']);
  }
  if (detail?.facets) result.facets=facets(detail.facets);
  if (Array.isArray(detail?.approachBuckets)) result.approachBuckets=recordMap(detail.approachBuckets,['range','sg','shots']);
  return result;
}

function publicForm(form) {
  return {
    ...pick(form,['asOf','throughRound','windowRounds','goalHandicap','scoringAverage','averageVsPar','scoringTrendImprovement','totalSG']),
    facets: facets(form.facets),
    scoring:pick(form.scoring,['eagle','birdie','par','bogey','doublePlus']),
    approach:{...pick(form.approach,['shots','greensPerRound','girPercentReported','averageProximityFeet','missTendency','lateralDispersionYards','depthDispersionYards']),buckets:recordMap(form.approach.buckets,['range','shots','sg'])},
    focusEstimates:recordMap(form.focusEstimates,['name','estimatedStrokes','share'])
  };
}

function publicTrackMan(tm) {
  const sessions=new Map();
  const importedShots=(tm.importedShots||[]).map((shot,i)=>{
    if(!sessions.has(shot.sessionId)) sessions.set(shot.sessionId,`session-${sessions.size+1}`);
    return {...pick(shot,['date','club','carryYards','totalYards','clubSpeedMph','ballSpeedMph','spinRpm','sideYards']),id:`shot-${i+1}`,sessionId:sessions.get(shot.sessionId)};
  });
  return {
    ...pick(tm,['asOf','virtualHandicap']),
    ...(tm.virtualHandicapStatus==='last_valid_revision'?{virtualHandicapStatus:'last_valid_revision'}:{}),
    handicapHistory:recordMap(tm.handicapHistory,['date','course','old','adjustedScore','differential','index']),
    activities:recordMap(tm.activities,['date','kind','name','score','net','combineScore','shots']),
    virtualRounds:(tm.virtualRounds||[]).map(round=>({
      ...pick(round,['date','course','tee','courseYardage','virtualHandicapBefore','scorecardHandicap','courseHandicap','score','netScore','holesPlayed','holeNumbers','pars','scores','yardages']),
      ...(Array.isArray(round.holeNotes)?{holeNotes:round.holeNotes.map(note=>({...pick(note,['hole','yardsShownInApp','extraStrokes','putts','summary']),shots:recordMap(note.shots,['club','yards','result'])}))}:{})
    })),
    combines:(tm.combines||[]).map(combine=>({...pick(combine,['date','score','estimatedHandicap','shots','shotsOver90','maxClubSpeedMphReported','longestDriveYards']),targets:recordMap(combine.targets,['target','yards','score','carry','total','fromPinFt','sideFt','clubSpeedMph','ballSpeedMph','spinRpm','attackAngleDeg'])})),
    rangeSessions:(tm.rangeSessions||[]).map(session=>({...pick(session,['date','name','shots','distanceMode']),missTendency:pick(session.missTendency,['long','right','short','left']),groups:recordMap(session.groups,['club','short','make','model','shots','targetYards','distanceYards','hitPercent','fromTargetYards'])})),
    shotReports:(tm.shotReports||[]).map(report=>({...pick(report,['date','label','normalized','normalization','units','columns']),clubs:recordMap(report.clubs,['type','short','shots','averageCarry','carryConsistency','averageClubSpeed','averageBallSpeed','averageSpin','averageSide'])})),
    importedShots
  };
}

function publicOpenGolf(open, courseNames) {
  const matches=Object.fromEntries(Object.entries(open.matches||{}).filter(([name])=>courseNames.has(name)));
  const courseIds=new Set(Object.values(matches));
  return {
    ...pick(open,['asOf','attribution','attributionUrl']),
    matches,
    review:Object.fromEntries(Object.entries(open.review||{}).filter(([name])=>courseNames.has(name)).map(([name,value])=>[name,pick(value,['note'])])),
    courses:Object.fromEntries(Object.entries(open.courses||{}).filter(([id])=>courseIds.has(id)).map(([id,course])=>[id,{
      ...pick(course,['id','name','city','state','par','holes','sourceUrl','asOf','hasGeometry','qualityNote']),
      tees:recordMap(course.tees,['key','name','color','gender','rating','slope','par','yards','yardageKey']),
      scorecard:recordMap(course.scorecard,['number','par','strokeIndex','yardages'])
    }]))
  };
}

function sourceStatus(state) {
  const notes={
    arccos:state.sources.arccos.mode==='official_api'?'Completed rounds imported from the approved Arccos API.':'Previously verified or member-supplied outdoor round data.',
    ghin:state.sources.ghin.mode==='direct_import'?'Member-supplied GHIN scores or index revisions.':'Linked USGA index. Direct GHIN score history is pending.',
    trackman:'Verified TrackMan player portal scorecards, member-supplied reports and shot-data imports.',
    openGolf:'Public OpenGolf scorecard data.'
  };
  return Object.fromEntries(Object.entries(notes).map(([name,note])=>[name,{...pick(state.sources[name],['mode','asOf','url']),note}]));
}

function publicSync(sync, connection) {
  const request=sync.accessRequest;
  const requestStatus=['sent','bounced','rerouted','awaiting_response','support_review','human_review','export_requested','approved','declined'].includes(request?.status)?request.status:'pending';
  const messages={
    sent:'An inquiry about approved Arccos API access is awaiting a response.',
    bounced:'The listed Arccos API email was undeliverable. An alternate support route has been identified.',
    rerouted:'The API access inquiry was rerouted to official Arccos customer support.',
    awaiting_response:'The Arccos access inquiry is awaiting a response.',
    support_review:'Member support reports personal API access and CSV round exports are unavailable. A developer access review has been requested.',
    human_review:'Member support reports personal API access and CSV round exports are unavailable. The official registration links were supplied and the case was escalated to a Customer Experience Manager.',
    export_requested:'The completed personal data access and portability request was sent to Arccos. Identity verification is pending, and a structured golf-data export has been requested.',
    approved:'Arccos API access is approved. Connection setup may still be required.',
    declined:'Direct Arccos API access is unavailable. Member-supplied round files remain supported.'
  };
  const message=connection.configured
    ? sync.status==='error'?'The last API check encountered an error. The most recent verified data remains available.':'An approved Arccos API connection is configured on the private source computer.'
    : sync.disconnected?'The Arccos connection was disconnected.':messages[requestStatus]||'Approved Arccos API access is required for automated round retrieval.';
  return {
    ...pick(sync,['lastSuccessful','lastImport','status']),
    message,
    accessRequest:{status:requestStatus,...pick(request,['date'])},
    publication:pick(sync.publication,['cadence','weekday','time','timezone','status']),
    providerRequests:{
      ghin:pick(sync.providerRequests?.ghin,['status','date']),
      trackman:pick(sync.providerRequests?.trackman,['status','date'])
    }
  };
}

// Publication is intentionally an allowlist of golf statistics. Private provider IDs,
// token storage, lookup approval, credentials, original GPS data and attachment paths
// are excluded even when new fields are added to the local data model.
export function publicDashboardData(state, open, connection = {}) {
  const roundDetails={};
  const rounds=state.rounds.filter(round=>!round.removedAt).map((round,i)=>{
    const publicId=`round-${i+1}`;
    const detail=state.roundDetails?.[round.arccosId];
    if(detail) roundDetails[publicId]=publicRoundDetail(detail);
    return {...pick(round,['date','course','holes','score','vsPar','sg','tee']),publicId};
  });
  const courseNames=new Set(rounds.map(round=>round.course));
  const sources=sourceStatus(state);
  const courseHistory=Object.fromEntries(Object.entries(state.courseHistory||{}).filter(([name])=>courseNames.has(name)).map(([name,course])=>[name,{
    ...pick(course,['asOf','rounds','average','best','totalSG','frontSG','backSG']),
    holes:recordMap(course.holes,['number','par','vsPar','sg','driving','approach','shortGame','putting'])
  }]));
  return {
    schemaVersion:state.schemaVersion,
    publicSnapshot:true,
    profile:{goalHandicap:state.profile.goalHandicap,timezone:state.profile.timezone},
    sources,
    handicapHistory:(state.handicapHistory||[]).map(row=>({...pick(row,['date','index','kind']),source:row.kind==='revision'?'GHIN revision':'Arccos linked USGA index'})),
    ghinScores:recordMap(state.ghinScores,['date','course','holes','adjustedScore','differential','rating','slope','tee','scoreType','counted']),
    rounds,roundDetails,
    form:publicForm(state.form),
    career:pick(state.career,['asOf','rounds','courses','holes','shots','birdies','eagles']),
    ...pick(state,['clubsAsOf','clubDistanceKind']),
    clubs:recordMap(state.clubs,['type','short','make','model','yards','shots','bias','range','estimated','sgPerPutt']),
    trackman:publicTrackMan(state.trackman),
    courseHistory,
    sync:publicSync(state.sync,connection),
    connection:pick(connection,['configured','auto','webhookReady','disconnected']),
    openGolf:publicOpenGolf(open,courseNames)
  };
}

export async function buildPublicDashboard(dir = DATA_DIR, destination = join(ROOT,'docs','index.html')) {
  const [state,open,connection]=await Promise.all([readDashboard(dir),readCourses(dir),arccosStatus(process.env,dir)]);
  const result=await writeDashboard(publicDashboardData(state,open,connection),destination);
  await writeFile(join(resolve(destination,'..'),'.nojekyll'),'');
  return result;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log(`Public dashboard built: ${await buildPublicDashboard()}`);
}
