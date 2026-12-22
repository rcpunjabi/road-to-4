(() => {
  'use strict';

  const dataElement = document.getElementById('roadData');
  let data = JSON.parse(dataElement.textContent);
  const main = document.getElementById('main');
  const publicView = data.publicSnapshot === true;
  const live = !publicView && location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname);
  const pageNames = { overview: 'My performance', rounds: 'Round history', bag: 'Club distances', practice: 'Winter practice', courses: 'Course planner', sync: 'Data & sync' };
  const ui = { period: 10, roundFilter: 'all', roundQuery: '', detailId: null, course: 'Village Links of Glen Ellyn', tee: '', hole: 5, candidates: [], courseQuery: '' };
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const number = (value, digits = 0) => finite(value) ? value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
  const signed = (value, digits = 1) => finite(value) ? (value > 0 ? '+' : value < 0 ? '−' : '') + number(Math.abs(value), digits) : '—';
  const over = value => finite(value) ? (value === 0 ? 'E' : signed(value, 0)) : '—';
  const index = value => finite(value) && value < 0 ? '+' + number(-value, 1) : number(value, 1);
  const color = value => finite(value) ? value < 0 ? 'negative' : value > 0 ? 'positive' : 'neutral' : 'neutral';
  const roundDate = date => date ? new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—';
  const dateShort = date => date ? new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—';
  const timeStamp = date => date ? new Date(date).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: data.profile.timezone }) + ' CT' : 'Awaiting first update';
  const sum = array => array.reduce((total, value) => total + value, 0);
  const mean = array => array.length ? sum(array) / array.length : null;
  const roundId = row => row.arccosId || row.publicId || [row.date, row.course, row.holes, row.score].join('|');
  const activeRounds = () => data.rounds.filter(row => !row.removedAt);
  const fullRounds = () => activeRounds().filter(row => row.holes === 18);
  const history = () => [...data.handicapHistory].sort((a, b) => b.date.localeCompare(a.date) || Number(b.kind === 'revision') - Number(a.kind === 'revision'));
  const currentIndex = () => history()[0];
  const cardHeader = (title, description = '', right = '') => `<header class="card-header"><div><h2>${escape(title)}</h2>${description ? `<p>${escape(description)}</p>` : ''}</div>${right}</header>`;
  const card = (title, description, body, right = '') => `<section class="card">${cardHeader(title,description,right)}${body}</section>`;
  const badge = (label, kind = '') => `<span class="badge ${escape(kind)}">${escape(label)}</span>`;
  const metric = (label, value, caption, kind = '') => `<div class="metric"><span class="metric-label">${escape(label)}</span><strong class="metric-value ${kind}">${escape(value)}</strong><small>${escape(caption)}</small></div>`;
  const pageHeading = (title, subtitle) => `<header class="page-heading"><div><h1>${escape(title)}</h1><p>${escape(subtitle)}</p></div></header>`;
  const button = (label, page) => `<button type="button" class="button secondary small" data-nav="${page}">${escape(label)} →</button>`;
  const external = (url, label) => {
    try { if (new URL(url).protocol === 'https:') return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`; }
    catch { /* A missing source link still has a readable label. */ }
    return escape(label);
  };
  const stat = (label, value) => `<div><strong>${escape(value)}</strong><small>${escape(label)}</small></div>`;

  function toast(message) {
    const node = document.getElementById('toast');
    node.textContent = message;
    node.classList.add('visible');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => node.classList.remove('visible'), 5500);
  }

  function scoreChart(rounds, value, label, { reverse = false, integer = true, goal = null } = {}) {
    const points = rounds.filter(row => finite(value(row)));
    if (!points.length) return '<div class="empty">No dated values in this view.</div>';
    const graphWidth = 520, graphHeight = 178, left = 40, right = 15, top = 14, bottom = 27;
    const values = points.map(value);
    if (finite(goal)) values.push(goal);
    const minValue = Math.min(...values), maxValue = Math.max(...values);
    const step = integer ? Math.max(1, Math.ceil((maxValue - minValue) / 4)) : Math.max(.5, Math.ceil((maxValue - minValue) / 4 * 2) / 2);
    const lower = Math.floor(minValue / step) * step - (minValue === maxValue ? step : 0);
    let upper = Math.ceil(maxValue / step) * step;
    if (upper === lower) upper = lower + step;
    const x = i => points.length === 1 ? (graphWidth + left - right) / 2 : left + i * (graphWidth-left-right) / (points.length-1);
    const y = n => top + (reverse ? (n-lower) : (upper-n)) / (upper-lower) * (graphHeight-top-bottom);
    const path = points.map((row,i) => `${i ? 'L' : 'M'} ${x(i).toFixed(2)} ${y(value(row)).toFixed(2)}`).join(' ');
    const area = points.length > 1 ? `${path} L ${x(points.length-1)} ${graphHeight-bottom} L ${x(0)} ${graphHeight-bottom} Z` : '';
    const ticks = [];
    for (let n = lower; n <= upper + .001; n += step) ticks.push(n);
    const datePositions = [...new Set([0, Math.floor((points.length-1)/2), points.length-1])];
    return `<div class="chart-wrap"><svg class="chart" viewBox="0 0 ${graphWidth} ${graphHeight}" role="img" aria-label="${escape(label)} from ${escape(roundDate(points[0].date))} to ${escape(roundDate(points.at(-1).date))}">
      <defs><linearGradient id="chart-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#80a77e" stop-opacity=".22"/><stop offset="1" stop-color="#80a77e" stop-opacity=".02"/></linearGradient></defs>
      ${ticks.map(t => `<line class="tick-grid" x1="${left}" x2="${graphWidth-right}" y1="${y(t)}" y2="${y(t)}"/><text x="${left-9}" y="${y(t)+4}" text-anchor="end">${number(t,integer?0:1)}</text>`).join('')}
      ${area ? `<path d="${area}" fill="url(#chart-area)"/>` : ''}
      ${finite(goal) ? `<line x1="${left}" x2="${graphWidth-right}" y1="${y(goal)}" y2="${y(goal)}" stroke="#ad9458" stroke-dasharray="5 4"/>` : ''}
      <path d="${path}" fill="none" stroke="#46785a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      ${points.map((row,i) => `<circle cx="${x(i)}" cy="${y(value(row))}" r="${points.length>22?3:4.2}" fill="#fdfdf8" stroke="#46785a" stroke-width="2"><title>${escape(dateShort(row.date))} · ${escape(row.course || label)} · ${number(value(row),integer?0:1)}</title></circle>`).join('')}
      ${datePositions.map(i => `<text x="${x(i)}" y="${graphHeight-5}" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}">${escape(dateShort(points[i].date))}</text>`).join('')}
    </svg></div>`;
  }

  function gainRows(facets) {
    return `<div class="sg-list">${[['Driving','driving'],['Approach','approach'],['Short game','shortGame'],['Putting','putting']].map(([label,key]) => {
      const value = facets[key];
      const width = finite(value) ? Math.min(value < 0 ? 79 : 21, Math.abs(value) / (value < 0 ? 3 : 1) * (value < 0 ? 79 : 21)) : 0;
      return `<div class="sg-row"><span class="sg-row-label">${label}</span><span class="sg-track"><span class="${value<0?'loss-bar':'gain-bar'}" style="left:${value<0?79-width:79}%;width:${width}%"></span></span><strong class="sg-row-number ${color(value)}">${signed(value)}</strong></div>`;
    }).join('')}</div>`;
  }

  function overview() {
    const rounds = activeRounds(), full = fullRounds(), last = full.slice(0,10), hc = currentIndex(), goal = data.profile.goalHandicap;
    const gap = hc ? Math.max(0,hc.index-goal) : null, form = data.form;
    const best = full.length ? Math.min(...full.map(row=>row.score)) : null;
    const graphRounds = (ui.period === 'all' ? full : full.slice(0, ui.period)).slice().reverse();
    const latest = rounds[0], latestDetail = latest ? data.roundDetails[roundId(latest)] : null;
    const formPeriod = form.throughRound ? `Arccos · last 10 through ${dateShort(form.throughRound)}` : 'Arccos form snapshot';
    const scoringGroups = [['Eagles / birdies',form.scoring.eagle+form.scoring.birdie,'#699167'],['Pars',form.scoring.par,'#9bb289'],['Bogeys',form.scoring.bogey,'#c4ae69'],['Double+',form.scoring.doublePlus,'#bd7658']];
    const scoringTotal = sum(scoringGroups.map(group=>group[1]));
    const comparisonText = latest && latest.date > form.throughRound ? `Detailed Arccos form remains dated ${dateShort(form.throughRound)}. Scores below use the latest imported rounds.` : 'Arccos dashboard report, compared with a 4-handicap benchmark.';
    const latestVirtual = data.trackman.virtualRounds[0];
    const bigVirtualHoles = latestVirtual ? virtualRoundHoles(latestVirtual).filter(hole=>hole.diff>=2) : [];
    const simulatorFocus = bigVirtualHoles.length ? `${latestVirtual.course} had ${bigVirtualHoles.length} double-or-worse holes adding ${sum(bigVirtualHoles.map(hole=>hole.diff))} strokes above par.` : 'Use the virtual scorecards to identify the holes where errors compound.';
    return pageHeading('Road to 4', 'Your playing history, scoring priorities and winter practice in one place.') +
      `<section class="hero"><div><span class="eyebrow">Official USGA handicap index</span><div class="hero-numbers"><span class="display hero-index">${index(hc?.index)}</span><span class="hero-arrow">→</span><span class="display hero-goal">${number(goal,1)}</span></div><p class="hero-note">${escape(hc?.source || 'Index pending')} · ${roundDate(hc?.date)}</p></div>
      <div class="hero-right"><span class="eyebrow">Handicap points to goal</span><span class="hero-gap">${number(gap,1)}</span><p>${gap === 0?'Goal index reached.': 'Keep tracking every posted revision and the rounds that drive it.'}</p><p class="hero-note">TrackMan virtual handicap <strong>${number(data.trackman.virtualHandicap,1)}</strong>${data.trackman.virtualHandicapStatus==='last_valid_revision'?' · last valid revision':''}</p></div></section>` +
      `<div class="metric-grid">${metric('18-hole scoring average',number(mean(last.map(row=>row.score)),1),`Last ${last.length} full rounds`)}${metric('Best 18-hole score',number(best),best===null?'':'Recorded outdoor history')}${metric('Rounds',number(rounds.length),`${full.length} full rounds · ${new Set(rounds.map(row=>row.course)).size} courses`)}${metric('Tracked shots',number(data.career.shots),`Arccos snapshot · ${number(data.career.holes)} holes`)}</div>` +
      `<div class="grid-2 wide-left">
        ${card('Scoring trend','Outdoor gross scores · 18-hole rounds',scoreChart(graphRounds,r=>r.score,'Outdoor scores')+`<div class="chart-caption"><span>${number(mean(graphRounds.map(r=>r.score)),1)} average</span><span>${graphRounds.length} rounds</span></div>`,`<div class="segmented" role="group" aria-label="Score history period">${[10,20,'all'].map(p=>`<button type="button" data-period="${p}" class="${ui.period===p?'selected':''}">${p==='all'?'All':p}</button>`).join('')}</div>`)}
        ${card('Strokes gained vs 4',formPeriod,gainRows(form.facets)+`<div class="trend-box"><strong>${signed(form.totalSG)} SG / round</strong><p class="subtle">${escape(comparisonText)}</p></div>`,badge('Arccos'))}
      </div>
      <div class="grid-2">
        ${card('Scoring distribution',`Last 10 Arccos rounds · ${scoringTotal} holes`,`<div class="scoring-bar" aria-label="Scoring distribution">${scoringGroups.map(([label,value,shade])=>`<span title="${escape(label)}: ${value}" style="width:${100*value/scoringTotal}%;background:${shade}"></span>`).join('')}</div><div class="scoring-list">${scoringGroups.map(([label,value,shade])=>`<div><strong style="color:${shade}">${value}</strong><small>${escape(label)}</small></div>`).join('')}</div><p class="subtle">${number(100*form.scoring.doublePlus/scoringTotal)}% of holes ended in double bogey or worse. Big numbers deserve focused practice.</p>`)}
        ${card('Approach priorities','Arccos comparison by distance',`<div class="stats-inline">${stat('Greens / round',number(form.approach.greensPerRound,1))}${stat('Avg proximity',number(form.approach.averageProximityFeet)+' ft')}${stat('Approach shots',number(form.approach.shots))}${stat('Common misses',form.approach.missTendency)}</div><div class="trend-box"><strong>125–150 yd</strong><br>−1.1 strokes gained per round across 44 shots. Focus on repeatable carry with PW, 9I and 8I.</div><p class="subtle">Arccos-reported GIR percentage ${number(form.approach.girPercentReported)}%. See all approach distance bands in Rounds.</p>`,button('All distances','rounds'))}
      </div>
      <div class="grid-2">
        ${card('Winter practice focus','TrackMan and Arccos findings',`<div class="priority"><span class="priority-icon">1</span><div><strong>Wedge distance control · 60–90 yd</strong><p>Combine scores of 24.3 at 60 and 51.5 at 90. Practice a repeatable carry ladder.</p></div></div><div class="priority"><span class="priority-icon">2</span><div><strong>Playable tee shots and recoveries</strong><p>${escape(simulatorFocus)}</p></div></div><div class="priority"><span class="priority-icon">3</span><div><strong>4–7 ft putting</strong><p>Arccos estimates 2.0 strokes of improvement from this range.</p></div></div>`,button('TrackMan','practice'))}
        ${latest ? card('Latest outdoor round',`${roundDate(latest.date)} · ${latest.course}`,`<div class="stats-inline">${stat('Gross',number(latest.score))}${stat('Vs par',over(latest.vsPar))}${stat('Putts',number(latestDetail?.putts))}${stat('GIR',latestDetail?.gir?`${latestDetail.gir.made}/${latestDetail.gir.chances}`:'—')}</div>${latestDetail?.fairways?`<p class="subtle">${latestDetail.fairways.made}/${latestDetail.fairways.chances} fairways · ${latestDetail.upAndDown?.made??'—'}/${latestDetail.upAndDown?.chances??'—'} up-and-down saves.</p>`:''}<div class="link-row"><button type="button" class="button secondary small" data-round="${escape(roundId(latest))}">Round detail →</button></div>`) : card('Latest outdoor round','', '<p>No outdoor rounds imported.</p>')}
      </div>`;
  }

  function roundDetail(row) {
    const detail = data.roundDetails[roundId(row)];
    return card(row.course, `${roundDate(row.date)} · ${row.holes} holes`, `<div class="stats-inline">${stat('Gross score',number(row.score))}${stat('Vs par',over(row.vsPar))}${stat('Putts',number(detail?.putts))}${stat('Strokes gained',signed(row.sg))}</div>${detail ? `<div class="stats-inline">${stat('Fairways',detail.fairways?`${detail.fairways.made}/${detail.fairways.chances}`:'—')}${stat('Greens in regulation',detail.gir?`${detail.gir.made}/${detail.gir.chances}`:'—')}${stat('Up and down',detail.upAndDown?`${detail.upAndDown.made}/${detail.upAndDown.chances}`:'—')}${stat(finite(detail.penalties)?'Penalties':'Temperature',finite(detail.penalties)?number(detail.penalties):finite(detail.temperatureF)?detail.temperatureF+'°F':'—')}</div>${detail.facets?gainRows(detail.facets):''}${detail.holeScores?scorecard(detail.holeScores,detail.holePars||[],detail.holePutts||[]):''}` : '<p class="subtle">Round score and aggregate strokes gained are available. Hole and category detail awaits a round report or API import.</p>'}`, `<button class="button secondary small" type="button" data-close-detail>Close</button>`);
  }

  function roundRows() {
    const q = ui.roundQuery.toLowerCase().trim();
    return activeRounds().filter(row => (ui.roundFilter==='all' || (ui.roundFilter==='full'?row.holes===18:row.holes!==18)) && (!q || row.course.toLowerCase().includes(q) || row.date.includes(q)));
  }
  function roundTable() {
    const rows = roundRows();
    return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Course</th><th class="right">Holes</th><th class="right">Score</th><th class="right">Vs par</th><th class="right">SG</th><th></th></tr></thead><tbody>${rows.map(row=>`<tr><td>${escape(dateShort(row.date))}</td><td><span class="table-primary">${escape(row.course)}</span></td><td class="right">${row.holes}</td><td class="right table-primary">${row.score}</td><td class="right ${color(-row.vsPar)}">${over(row.vsPar)}</td><td class="right ${color(row.sg)}">${signed(row.sg)}</td><td class="right"><button type="button" class="row-button" data-round="${escape(roundId(row))}">View</button></td></tr>`).join('')}</tbody></table>${rows.length?'':'<p class="empty">No rounds match the current filter.</p>'}</div><p class="subtle" id="round-count">Showing ${rows.length} of ${activeRounds().length} outdoor rounds.</p>`;
  }
  function roundsPage() {
    const selected = activeRounds().find(row=>roundId(row)===ui.detailId);
    const scores = data.ghinScores || [];
    return pageHeading('Round history','Outdoor Arccos scores, handicap revisions, and distance-specific performance.') +
      `<div id="detail-region">${selected ? roundDetail(selected) : ''}</div>
      ${card('Outdoor rounds','Filter the complete recorded history',`<div class="controls"><div class="field grow"><label for="round-search">Course or date</label><input id="round-search" type="search" placeholder="Search rounds" value="${escape(ui.roundQuery)}"></div><div class="field narrow"><label for="round-filter">Round length</label><select id="round-filter"><option value="all" ${ui.roundFilter==='all'?'selected':''}>All</option><option value="full" ${ui.roundFilter==='full'?'selected':''}>18 holes</option><option value="partial" ${ui.roundFilter==='partial'?'selected':''}>Partial</option></select></div></div><div id="round-table">${roundTable()}</div>`,badge(`${fullRounds().length} full`))}
      <div class="grid-2">
        ${card('Approach performance','Arccos report vs a 4-handicap benchmark',`<div class="table-wrap"><table><thead><tr><th>Distance (yd)</th><th class="right">Shots</th><th class="right">SG / round</th></tr></thead><tbody>${data.form.approach.buckets.map(row=>`<tr><td>${escape(row.range)}</td><td class="right">${row.shots}</td><td class="right ${color(row.sg)}">${signed(row.sg)}</td></tr>`).join('')}</tbody></table></div><p class="subtle">Reported through ${roundDate(data.form.throughRound)}.</p>`)}
        ${card('Arccos improvement estimates','Estimated opportunities displayed in the source dashboard',`<div class="priority-list">${data.form.focusEstimates.map((row,i)=>`<div class="priority"><span class="priority-icon">${i+1}</span><div><strong>${escape(row.name)}</strong><p>${number(row.estimatedStrokes,1)} estimated strokes · ${row.share}% of identified opportunity</p></div></div>`).join('')}</div><p class="subtle">Source estimates are opportunities. Actual handicap changes depend on eligible score differentials.</p>`)}
      </div>
      ${card('GHIN handicap history','Dated USGA Handicap Index observations and revisions',history().length>1 ? scoreChart(history().slice().reverse(),r=>r.index,'USGA index',{integer:false,goal:data.profile.goalHandicap})+`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Source</th><th class="right">Index</th></tr></thead><tbody>${history().map(row=>`<tr><td>${roundDate(row.date)}</td><td>${escape(row.source)}</td><td class="right">${index(row.index)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="stats-inline">${stat('Latest linked index',index(currentIndex()?.index))}${stat('Recorded',dateShort(currentIndex()?.date))}</div><p class="subtle">Direct GHIN revision history is awaiting import. The available index was verified in the linked Arccos account.</p>`,button('Import GHIN','sync'))}
      ${card('GHIN score history','Adjusted scores and differentials govern the official index',scores.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Course</th><th class="right">Adjusted</th><th class="right">Differential</th><th class="right">Slope</th></tr></thead><tbody>${scores.map(row=>`<tr><td>${dateShort(row.date)}</td><td>${escape(row.course)}${row.counted?'<span class="table-secondary">Counted score</span>':''}</td><td class="right">${number(row.adjustedScore)}</td><td class="right">${number(row.differential,1)}</td><td class="right">${number(row.slope)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No direct GHIN scores imported yet.</p>')}`;
  }

  const clubMakes = { 'G440 Max': 'Ping', 'ST-230z': 'Mizuno', ZX7: 'Srixon', T24: 'Mizuno', 'M Craft 3': 'Mizuno' };
  const normalizedCarry = value => finite(value) ? value * 1.0936133 : null;
  const octReport = () => data.trackman.shotReports.find(report => report.date==='2026-10-18') || data.trackman.shotReports[0];
  const rangeReport = () => data.trackman.rangeSessions.find(report => report.date==='2026-12-11') || data.trackman.rangeSessions[0];
  function rangeClubs() {
    const results = {};
    for (const group of rangeReport()?.groups || []) {
      const entry = results[group.short] ||= { shots: 0, distance: 0 };
      entry.shots += group.shots;
      entry.distance += group.shots * group.distanceYards;
    }
    return results;
  }
  function bagPage() {
    const carry = Object.fromEntries((octReport()?.clubs || []).map(c=>[c.short,c]));
    const total = rangeClubs();
    const maxDistance = Math.max(1,...data.clubs.map(c=>c.yards||0));
    const rows = data.clubs.map(c => {
      const report = carry[c.short], range = total[c.short];
      return `<tr><td><span class="table-primary">${escape(c.type)}</span><span class="table-secondary">${escape([c.make||clubMakes[c.model],c.model].filter(Boolean).join(' '))}</span></td><td class="right table-primary">${number(c.yards)}${c.estimated?'*':''}<span class="table-secondary">${finite(c.shots)?c.shots+' shots':c.estimated?'Estimated':''}</span></td><td class="right">${report?number(normalizedCarry(report.averageCarry)):'—'}${report?`<span class="table-secondary">${report.shots.length} shots</span>`:''}</td><td class="right">${range?number(range.distance/range.shots,1):'—'}${range?`<span class="table-secondary">${range.shots} shots</span>`:''}</td><td class="right">${escape(c.bias || '—')}</td></tr>`;
    });
    const imported = data.trackman.importedShots || [];
    const importedSessions = {};
    for (const shot of imported) {
      const key = `${shot.sessionId}|${shot.date}|${shot.club}`;
      (importedSessions[key] ||= { date:shot.date, club:shot.club, shots:[] }).shots.push(shot);
    }
    const clubMetric=data.clubDistanceKind==='api_normalized'?'Arccos API normalized distance':data.clubDistanceKind==='member_import'?'Imported on-course distance':'Arccos Smart Distance';
    return pageHeading('My bag','Your verified on-course club distances and indoor measured distances.') +
      `<div class="metric-grid three">${metric('Clubs in Arccos',number(data.clubs.length),`Verified ${dateShort(data.clubsAsOf)}`)}${metric('Driver distance',number(data.clubs.find(c=>c.short==='DR')?.yards)+' yd',clubMetric)}${metric('Dec 11 driver total',number(total.DR?total.DR.distance/total.DR.shots:null,1)+' yd',total.DR?`${total.DR.shots} virtual-range shots`:'TrackMan range')}</div>
      <div class="notice">${escape(clubMetric)} reflects on-course performance. TrackMan carries are normalized launch-monitor measurements, and Dec 11 distances include simulated rollout. The different measurement conditions are important when comparing gapping.</div>
      <div class="grid-2 wide-left">
        ${card('The bag',`${clubMetric} · ${roundDate(data.clubsAsOf)}`,`<div class="gap-chart">${data.clubs.filter(c=>finite(c.yards)).map(c=>`<div class="gap-row"><span class="gap-name">${escape(c.short)}</span><div class="gap-track"><span class="${c.estimated?'estimated':''}" style="width:${100*c.yards/maxDistance}%"></span></div><span class="gap-value">${number(c.yards)}${c.estimated?'*':''} yd</span></div>`).join('')}</div>${data.clubs.some(c=>c.estimated)?'<p class="subtle">* Estimated distances have no recorded sample.</p>':''}`)}
        ${card('What to test next','Gapping questions from the two datasets',`<div class="priority"><span class="priority-icon">1</span><div><strong>4-hybrid vs 5-iron</strong><p>Dec 11 total averaged 171.4 yd with the hybrid and 185.3 yd with the 5-iron. Retest the hybrid with 10–15 representative shots and record carry.</p></div></div><div class="priority"><span class="priority-icon">2</span><div><strong>4-iron and 7-wood</strong><p>4-iron outdoor distance is estimated. Oct 18 tested a 7-wood at 227 yd normalized carry (3 shots) and a 3-iron at 180 yd (6 shots). Both were test clubs absent from the current outdoor bag.</p></div></div><div class="priority"><span class="priority-icon">3</span><div><strong>Wedge carry matrix</strong><p>Record real carry for 50°, 54° and 58° using three repeatable swing lengths, especially 60–90 yd.</p></div></div>`)}
      </div>
      ${card('Distance comparison','Yards · current outdoor bag',`<div class="table-wrap"><table><thead><tr><th>Club</th><th class="right">${escape(clubMetric)}</th><th class="right">Oct 18 carry</th><th class="right">Dec 11 total</th><th class="right">Arccos bias</th></tr></thead><tbody>${rows.join('')}</tbody></table></div><p class="subtle">Missing values have no corresponding sample in the captured report. The full TrackMan My Bag configuration is available in the mobile app.</p>`)}
      ${card('Indoor shot analysis','Oct 18 normalized carry · includes test clubs',shotReportTable(octReport()))}
      ${imported.length ? card('Imported TrackMan sessions','Measured carry by club and session',`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Club</th><th class="right">Shots</th><th class="right">Avg carry</th><th class="right">Avg total</th></tr></thead><tbody>${Object.values(importedSessions).map(s=>`<tr><td>${roundDate(s.date)}</td><td>${escape(s.club)}</td><td class="right">${s.shots.length}</td><td class="right">${number(mean(s.shots.map(x=>x.carryYards)),1)}</td><td class="right">${number(mean(s.shots.map(x=>x.totalYards).filter(finite)),1)}</td></tr>`).join('')}</tbody></table></div>`) : ''}`;
  }

  function shotReportTable(report) {
    if (!report) return '<p class="empty">No TrackMan shot analysis report imported.</p>';
    return `<div class="table-wrap"><table><thead><tr><th>Club</th><th class="right">Shots</th><th class="right">Carry (yd)</th><th class="right">Carry variation (yd)</th><th class="right">Club mph</th><th class="right">Ball mph</th><th class="right">Spin rpm</th><th class="right">Side (yd)</th></tr></thead><tbody>${report.clubs.map(c=>`<tr><td class="table-primary">${escape(c.type)}</td><td class="right">${c.shots.length}</td><td class="right table-primary">${number(normalizedCarry(c.averageCarry),1)}</td><td class="right">${number(normalizedCarry(c.carryConsistency),1)}</td><td class="right">${number(c.averageClubSpeed*2.236936,1)}</td><td class="right">${number(c.averageBallSpeed*2.236936,1)}</td><td class="right">${number(c.averageSpin)}</td><td class="right">${signed(normalizedCarry(c.averageSide),1)}</td></tr>`).join('')}</tbody></table></div><p class="subtle">${roundDate(report.date)} · ${escape(report.normalization)}. Original report in metres and m/s, converted to yards and mph. Side is signed: right positive, left negative.</p>`;
  }

  function scorecard(scores, pars, putts = [], holeNumbers = []) {
    let result = '';
    for (let start=0; start<scores.length; start+=9) {
      result += `<div class="scorecard-visual">${scores.slice(start,start+9).map((score,i)=>{
        const n=start+i, hole=holeNumbers[n]??n+1, par=pars[n], diff=finite(par)&&finite(score)?score-par:null, label=finite(diff)?over(diff):finite(putts[n])?`${putts[n]}p`:'';
        const style=diff===null?'':diff<0?'birdie':diff===1?'bogey':diff>=2?'big':'';
        return `<div class="hole-cell ${style}" title="Hole ${hole}${finite(par)?', par '+par:''}"><small>${hole}</small><strong>${number(score)}</strong><small>${escape(label)}</small></div>`;
      }).join('')}</div>`;
    }
    return result;
  }

  function virtualRoundHoles(round) {
    return round.scores.map((score,i)=>({number:round.holeNumbers?.[i]??i+1,score,par:round.pars[i],diff:score-round.pars[i]}));
  }

  function virtualRoundCard(round) {
    const holes=virtualRoundHoles(round);
    const par=sum(holes.map(hole=>hole.par)), diff=round.score-par;
    const big=holes.filter(hole=>hole.diff>=2), bigStrokes=sum(big.map(hole=>hole.diff));
    const front=holes.filter(hole=>hole.number<=9), back=holes.filter(hole=>hole.number>=10);
    const nineSummary=(segment,name)=>segment.length?`${segment.length===9?name:'Holes '+segment.map(hole=>hole.number).join(', ')} ${sum(segment.map(hole=>hole.score))} (${over(sum(segment.map(hole=>hole.diff)))})`:null;
    const segments=[nineSummary(front,'Front nine'),nineSummary(back,'Back nine')].filter(Boolean);
    const otherHoles=holes.length-big.length;
    const trend=big.length?`${big.length} ${big.length===1?'hole added':'holes added'} ${bigStrokes} strokes above par.${otherHoles?` The other ${otherHoles} holes totaled ${over(diff-bigStrokes)}.`:''}`:'Every recorded hole finished at bogey or better.';
    const net=finite(round.netScore)?`${number(round.netScore)} (${over(round.netScore-par)})`:'—';
    const scorecardHandicap=round.scorecardHandicap??round.virtualHandicapBefore;
    return card(round.course,`${roundDate(round.date)} · ${round.holesPlayed} holes · ${round.tee} tees`,
      `<div class="stats-inline">${stat('Gross',number(round.score))}${stat('Vs par',over(diff))}${stat('Net score',net)}${stat('Big holes',big.length+' · '+over(bigStrokes))}</div>
      ${scorecard(round.scores,round.pars,[],round.holeNumbers)}
      <p class="subtle">${escape(segments.join(' · '))}${round.yardages?.length?` · ${number(sum(round.yardages))} yd played`:''}.</p>
      ${finite(scorecardHandicap)&&finite(round.courseHandicap)?`<p class="subtle">Scorecard handicap ${number(scorecardHandicap,1)} · course handicap ${number(round.courseHandicap)}${finite(round.netScore)?` · ${number(round.score-round.netScore)} strokes applied`:''}.</p>`:''}
      <div class="trend-box"><strong>${big.length?`Holes ${big.map(hole=>hole.number).join(', ')} · ${over(bigStrokes)}`:'No double bogeys or worse'}</strong><p>${escape(trend)}</p></div>
      ${round.holeNotes?.length?`<div class="section-title"><h3>Hole sequences</h3>${badge('TrackMan app')}</div><div class="hole-summary">${round.holeNotes.map(note=>{
        const delta=holes.find(hole=>hole.number===note.hole)?.diff;
        return `<div class="hole-note"><header><strong>Hole ${note.hole} · ${note.yardsShownInApp} yd</strong>${badge(over(delta),delta>=2?'loss':'')}</header><p>${escape(note.summary)}</p><p class="shots">${note.shots.map(shot=>`${escape(shot.club)} ${number(shot.yards,1)} yd${shot.result?' ('+escape(shot.result)+')':''}`).join(' → ')} · ${note.putts} putt${note.putts===1?'':'s'}${note.extraStrokes?' · '+note.extraStrokes+' extra stroke':''}</p></div>`;
      }).join('')}</div><p class="subtle">Shot sequences display the visible records. Zero-yard tee entries are preserved and their cause is unconfirmed.</p>`:''}`,badge('Virtual golf'));
  }

  function practicePage() {
    const tm=data.trackman, combine=tm.combines[0], range=rangeReport(), report=octReport(), virtual=tm.virtualRounds;
    const latestRange=tm.activities.find(activity=>activity.kind==='Virtual range');
    const lastValidHandicap=tm.virtualHandicapStatus==='last_valid_revision';
    const recentImports=new Map();
    for(const shot of tm.importedShots||[]) {
      const key=`${shot.sessionId}|${shot.date}`;
      if(!recentImports.has(key)) recentImports.set(key,{date:shot.date,shots:[]});
      recentImports.get(key).shots.push(shot);
    }
    const bestTarget=combine ? [...combine.targets].sort((a,b)=>b.score-a.score)[0] : null;
    const worstTarget=combine ? [...combine.targets].sort((a,b)=>a.score-b.score)[0] : null;
    const drive=combine?.targets.find(t=>t.target==='Drive');
    const sourceDate=rangeDate=>rangeDate?roundDate(rangeDate):'—';
    return pageHeading('TrackMan practice','Simulator golf, skills testing and launch-monitor work for the offseason.') +
      `<div class="metric-grid">${metric(lastValidHandicap?'Last valid virtual handicap':'Virtual handicap',number(tm.virtualHandicap,1),lastValidHandicap?`TrackMan revision · ${dateShort(tm.handicapHistory.at(-1)?.date)}`:'Simulator index · independently tracked')}${metric('Latest Combine',number(combine?.score,1),combine?`${combine.shots} shots · ${dateShort(combine.date)}`:'')}${metric('Latest range shots',number(latestRange?.shots??range?.shots),latestRange?`${dateShort(latestRange.date)} · ${latestRange.date===range?.date?'total-distance report':'portal activity'}`:range?dateShort(range.date):'')}${metric('Misses short',finite(range?.missTendency.short)?number(range.missTendency.short)+'%':'—',range?`${dateShort(range.date)} missed targets`:'')}</div>
      <div class="grid-2 wide-left">
        ${card('Virtual handicap',lastValidHandicap?'Valid TrackMan handicap revisions':'TrackMan revisions · 2026',scoreChart(tm.handicapHistory,r=>r.index,'TrackMan virtual handicap',{integer:false,goal:data.profile.goalHandicap})+`<div class="chart-caption"><span>${dateShort(tm.handicapHistory[0]?.date)} · ${number(tm.handicapHistory[0]?.index,1)}</span><span>${dateShort(tm.handicapHistory.at(-1)?.date)} · ${number(tm.virtualHandicap,1)}</span></div>`,badge('Simulator'))}
        ${card('Winter priorities','Practice drills based on the supplied sessions',`<div class="priority-list"><div class="priority"><span class="priority-icon">1</span><div><strong>60–90 yd wedges</strong><p>Spend 20 minutes on 60 / 70 / 80 / 90 yd carry targets. Record ten balls per distance and average both error and proximity.</p></div></div><div class="priority"><span class="priority-icon">2</span><div><strong>Hybrid and driver dispersion</strong><p>Test 5I, 4H and 5W carry with the same target width. Score driver corridors using both 250 and 270 yd targets.</p></div></div><div class="priority"><span class="priority-icon">3</span><div><strong>Transfer to the course</strong><p>Practice center-green approaches at 125–150 yd, 4–7 ft putts, and a safe recovery route after trouble.</p></div></div></div>`)}
      </div>
      <div class="grid-2">${virtual.map(virtualRoundCard).join('')}</div>
      ${combine ? card('TrackMan Combine',`${roundDate(combine.date)} · ${combine.shots} shots`,`<div class="stats-inline">${stat('Combine score',number(combine.score,1))}${stat('Shots above 90',number(combine.shotsOver90))}${stat('Best target',bestTarget?bestTarget.target+' yd':'—')}${stat('Weakest target',worstTarget?worstTarget.target+' yd':'—')}</div>
        <div class="target-scroll"><div class="range-targets">${combine.targets.map(target=>`<div class="target-column"><strong class="${target.score<60?'negative':''}">${number(target.score,1)}</strong><div class="target-track" title="${escape(target.target)}: ${number(target.score,1)}"><span class="${target.score<60?'low':target.score<70?'middle':''}" style="height:${Math.min(100,target.score)}%"></span></div><span>${escape(target.target)}</span></div>`).join('')}</div></div><div class="mini-legend"><span><i style="background:#bb7454"></i> Below 60</span><span><i style="background:#b6a46b"></i> 60–69.9</span><span><i style="background:#779671"></i> 70 or higher</span></div>
        <div class="table-wrap"><table><thead><tr><th>Target (yd)</th><th class="right">Score</th><th class="right">Avg carry</th><th class="right">Avg total</th><th class="right">Avg from pin (ft)</th></tr></thead><tbody>${combine.targets.map(t=>`<tr><td>${escape(t.target)}</td><td class="right ${t.score<60?'negative':'table-primary'}">${number(t.score,1)}</td><td class="right">${number(t.carry,1)}</td><td class="right">${number(t.total,1)}</td><td class="right">${number(t.fromPinFt,1)}</td></tr>`).join('')}</tbody></table></div>
        ${drive?`<div class="trend-box"><strong>Driver · ${number(drive.carry,1)} carry / ${number(drive.total)} total yd</strong><p>${number(drive.clubSpeedMph)} mph club speed · ${number(drive.ballSpeedMph,1)} mph ball speed · ${number(drive.spinRpm)} rpm spin · ${number(drive.sideFt,1)} ft average right.</p></div>`:''}<p class="subtle">Combine estimated handicap ${number(combine.estimatedHandicap)}. Longest drive ${number(combine.longestDriveYards,1)} yd. The detailed target report identifies 140 yd as the highest-scoring target.</p>`,badge('Skills test')) : ''}
      ${range ? `<div class="grid-2 wide-left">
        ${card('Virtual range targets',`${sourceDate(range.date)} · ${range.shots} shots · ${range.distanceMode} distance`,`<div class="table-wrap"><table><thead><tr><th>Club</th><th class="right">Target</th><th class="right">Avg total</th><th class="right">Hit</th><th class="right">From target</th><th class="right">Shots</th></tr></thead><tbody>${range.groups.map(g=>`<tr><td><strong>${escape(g.short)}</strong><span class="table-secondary">${escape(g.model)}</span></td><td class="right">${number(g.targetYards)}</td><td class="right ${g.distanceYards-g.targetYards<-20?'negative':''}">${number(g.distanceYards,1)}</td><td class="right">${g.hitPercent}%</td><td class="right ${g.fromTargetYards>30?'negative':''}">${number(g.fromTargetYards,1)}</td><td class="right">${g.shots}</td></tr>`).join('')}</tbody></table></div><p class="subtle">Distances and target errors in yards. Driver groups use different targets and remain separate.</p>`,badge('Mobile report'))}
        ${card('Where shots missed','Distribution of missed range targets',`<div class="miss-list">${[['Short','short'],['Right','right'],['Left','left'],['Long','long']].map(([label,key])=>`<div class="miss-row"><span>${label}</span><div class="gap-track"><span class="${key}" style="width:${range.missTendency[key]}%"></span></div><strong>${range.missTendency[key]}%</strong></div>`).join('')}</div><p class="subtle">Reported percentages are rounded and may not sum to 100%.</p><div class="trend-box"><strong>Best average proximity · 9I</strong><p>7.2 yd from target, 75% hits (4 shots). 5I hit 80% (5 shots). 4H averaged 54.9 yd from target.</p></div>`)}
      </div>` : ''}
      ${report ? card('Launch-monitor analysis',`${sourceDate(report.date)} · ${sum(report.clubs.map(c=>c.shots.length))} shots · normalized carry`,shotReportTable(report)+`<details><summary>Individual shots</summary><div class="table-wrap"><table><thead><tr><th>Club</th><th class="right">#</th><th class="right">Carry yd</th><th class="right">Side yd</th><th class="right">Club mph</th><th class="right">Ball mph</th><th class="right">Spin rpm</th><th class="right">Attack °</th></tr></thead><tbody>${report.clubs.flatMap(c=>c.shots.map((s,i)=>`<tr><td>${escape(c.type)}</td><td class="right">${i+1}</td><td class="right">${number(normalizedCarry(s[4]),1)}</td><td class="right">${signed(normalizedCarry(s[5]),1)}</td><td class="right">${number(s[0]*2.236936,1)}</td><td class="right">${number(s[2]*2.236936,1)}</td><td class="right">${number(s[3])}</td><td class="right">${signed(s[1])}</td></tr>`)).join('')}</tbody></table></div></details>`,button('My bag','bag')):''}
      ${recentImports.size?card('Imported shot sessions','Recent CSV sessions included in the weekly dashboard',`<div class="table-wrap"><table><thead><tr><th>Date</th><th class="right">Shots</th><th class="right">Clubs</th></tr></thead><tbody>${[...recentImports.values()].sort((a,b)=>b.date.localeCompare(a.date)).map(session=>`<tr><td>${roundDate(session.date)}</td><td class="right">${session.shots.length}</td><td class="right">${new Set(session.shots.map(shot=>shot.club)).size}</td></tr>`).join('')}</tbody></table></div>`,button('Club distances','bag')):''}
      ${card('TrackMan activity log',`${tm.activities.length} verified activities · player portal`,`<div class="activity-list">${tm.activities.map(a=>`<div><div><strong>${escape(a.name)}</strong><small>${roundDate(a.date)} · ${escape(a.kind)}</small></div><span>${finite(a.combineScore)?number(a.combineScore,1)+' Combine':finite(a.score)?number(a.score)+' gross'+(finite(a.net)?' · '+over(a.net)+' net':''):finite(a.shots)?number(a.shots)+' shots':''}</span></div>`).join('')}</div>`,button('Import new data','sync'))}`;
  }

  function courseNames() { return [...new Set(activeRounds().map(row=>row.course))].sort((a,b)=>a.localeCompare(b)); }
  function courseCoverage() {
    const open=data.openGolf, names=courseNames(), matched=names.filter(name=>open.matches[name]);
    return { names, matched, available:matched.filter(name=>open.courses[open.matches[name]]?.scorecard?.length) };
  }
  function displayCourse(name) {
    const open=data.openGolf, matched=open.matches[name], publicCourse=open.courses[matched], review=open.review[name];
    const played=activeRounds().filter(r=>r.course===name), full=played.filter(r=>r.holes===18);
    const teeOptions=publicCourse?.tees || [];
    const selectedTee=teeOptions.find(t=>t.key===ui.tee) || teeOptions.find(t=>t.yardageKey==='white' && t.gender==='Male') || teeOptions.find(t=>t.yardageKey) || teeOptions[0];
    if (selectedTee) ui.tee=selectedTee.key;
    const holes=publicCourse?.scorecard || [], historical=data.courseHistory[name];
    const selectedHole=holes.find(h=>h.number===ui.hole) || holes[0];
    if(selectedHole) ui.hole=selectedHole.number;
    const yd=selectedHole?.yardages?.[selectedTee?.yardageKey];
    const driver=data.clubs.find(c=>c.short==='DR')?.yards, wood=data.clubs.find(c=>c.short==='5W')?.yards;
    const plan=(label,distance)=>`<div><small>${label} · ${number(distance)} yd smart distance</small><strong>${number(Math.max(0,yd-distance))} yd</strong><p>Approximate remaining distance</p></div>`;
    const publicLink=publicCourse?external(publicCourse.sourceUrl,'Public course record'):'';
    const status=publicCourse?(holes.length?badge('Scorecard matched'):badge('Venue only','warn')):badge('Needs review','warn');
    const courseCard=card('Selected course','Course scorecard and outdoor history',
      `<div class="course-hero"><div><h2>${escape(name)}</h2><p class="subtle">${escape(publicCourse?[publicCourse.city,publicCourse.state].filter(Boolean).join(', '):'Public layout match pending')}</p></div>${status}</div>
      <div class="course-kpis"><div><strong>${played.length}</strong><small>Rounds played</small></div><div><strong>${number(mean(full.map(r=>r.score)),1)}</strong><small>Full-round average</small></div><div><strong>${full.length?number(Math.min(...full.map(r=>r.score))):'—'}</strong><small>Best full round</small></div></div>
      ${publicCourse&&teeOptions.length?`<div class="controls" style="margin-top:16px"><div class="field grow"><label for="tee-select">Tee and rating</label><select id="tee-select">${teeOptions.map(t=>`<option value="${escape(t.key)}" ${t.key===selectedTee.key?'selected':''}>${escape(t.name)}${t.gender?' · '+escape(t.gender):''} · ${number(t.yards)} yd</option>`).join('')}</select></div></div><div class="course-kpis"><div><strong>${number(selectedTee?.yards)}</strong><small>Yards</small></div><div><strong>${number(selectedTee?.par ?? publicCourse.par)}</strong><small>Par</small></div><div><strong>${number(selectedTee?.rating,1)}</strong><small>Rating</small></div><div><strong>${number(selectedTee?.slope)}</strong><small>Slope</small></div></div>`:''}
      ${publicCourse?.qualityNote?`<p class="notice warn" style="margin:15px 0 0">${escape(publicCourse.qualityNote)}</p>`:''}
      ${review?`<p class="notice warn" style="margin:15px 0 0">${escape(review.note)}</p>`:''}
      ${publicLink?`<p class="subtle">${publicLink} · ${roundDate(publicCourse.asOf)}</p>`:''}`);
    const holeTable=holes.length ? card('Scorecard','Choose a hole for distance planning',`<div class="table-wrap"><table><thead><tr><th>Hole</th><th class="right">Par</th><th class="right">SI</th><th class="right">Yards</th>${historical?'<th class="right">Avg vs par</th><th class="right">SG</th>':''}</tr></thead><tbody>${holes.map(h=>{
      const previous=historical?.holes.find(r=>r.number===h.number);
      return `<tr><td><button type="button" class="row-button" data-hole="${h.number}">Hole ${h.number}</button>${h.number===selectedHole?.number?' ·':''}</td><td class="right">${number(h.par)}</td><td class="right">${number(h.strokeIndex)}</td><td class="right">${number(h.yardages?.[selectedTee?.yardageKey])}</td>${historical?`<td class="right ${color(-previous?.vsPar)}">${signed(previous?.vsPar)}</td><td class="right ${color(previous?.sg)}">${signed(previous?.sg)}</td>`:''}</tr>`;
    }).join('')}</tbody></table></div>`) : '';
    const previous=historical?.holes.find(h=>h.number===selectedHole?.number);
    const holePlan=selectedHole ? card(`Hole ${selectedHole.number} · par ${selectedHole.par??'—'}`,`${number(yd)} yd from ${selectedTee?.name||'selected'} tees`,
      `<div class="stats-inline">${stat('Yards',number(yd))}${stat('Stroke index',number(selectedHole.strokeIndex))}${stat('Your avg vs par',signed(previous?.vsPar))}${stat('Your SG',signed(previous?.sg))}</div>
      ${selectedHole.par>=4&&finite(yd)&&finite(driver)&&finite(wood)?`<div class="course-plan">${plan('Driver',driver)}${plan('5 wood',wood)}</div>`:selectedHole.par===3&&finite(yd)?`<div class="trend-box">Compare ${number(yd)} yd with your measured carry chart in My bag.</div>`:''}
      ${previous?.number===5&&name==='Village Links of Glen Ellyn'?'<div class="trend-box"><strong>Scoring priority</strong><p>Seven-round average of +1.3 strokes to par. Driving and approach each lost 0.5 strokes vs the benchmark here. Pick a tee target that keeps the next shot playable.</p></div>':''}
      <p class="subtle">Estimates use nominal scorecard yardage and Arccos Smart Distance. Check actual lie, wind, carry requirements and hazards before choosing a club. OpenGolf geometry is ${publicCourse.hasGeometry?'available in the course record':'unavailable in this record'}.</p>`) : '';
    const reviewBody = publicView ? '<p class="subtle">This layout remains in the course matching review. A confirmed scorecard will be published with a later update.</p>' : `<div class="controls"><div class="field grow"><label for="course-search">Public course name</label><input id="course-search" value="${escape(ui.courseQuery||name)}" placeholder="Course name"></div><button type="button" class="button secondary" data-course-search ${live?'':'disabled'}>Search OpenGolf</button></div>
      ${ui.candidates.length?`<div class="table-wrap"><table><thead><tr><th>Candidate</th><th>Location</th><th></th></tr></thead><tbody>${ui.candidates.map(c=>`<tr><td>${escape(c.name)}</td><td>${escape([c.city,c.state].filter(Boolean).join(', '))}</td><td><button class="button small secondary" type="button" data-match="${escape(c.id)}">Match</button></td></tr>`).join('')}</tbody></table></div>`:'<p class="subtle">Choose a candidate only after confirming it is the correct layout. Search transmits the public course name under your existing OpenGolf lookup approval.</p>'}`;
    return `${courseCard}${holePlan}${holeTable}${!holes.length?card('Match an exact layout','OpenGolf scorecard review',reviewBody):''}`;
  }
  function coursesPage() {
    const coverage=courseCoverage(), open=data.openGolf;
    if(!coverage.names.includes(ui.course)) ui.course=coverage.names[0]||'';
    return pageHeading('Course planner','Use public scorecards with the courses you have played and your own club distances.') +
      `<div class="metric-grid three">${metric('Layouts in your history',number(coverage.names.length),'Arccos')}${metric('Matched layouts',number(coverage.matched.length),'OpenGolf venue/layout records')}${metric('Usable scorecards',number(coverage.available.length),'Hole-level yardages available')}</div>
      <section class="card"><div class="field"><label for="course-select">Choose a course from your history</label><select id="course-select">${coverage.names.map(name=>`<option value="${escape(name)}" ${name===ui.course?'selected':''}>${escape(name)}${open.matches[name]?' · matched':' · review'}</option>`).join('')}</select></div></section>
      ${ui.course?displayCourse(ui.course):'<p class="empty">Import an outdoor round to add a course.</p>'}
      ${card('Course matching review','Layouts that need a distinct public scorecard',`<div class="table-wrap"><table><thead><tr><th>Course</th><th>Match status</th></tr></thead><tbody>${coverage.names.filter(name=>!open.matches[name]||!open.courses[open.matches[name]]?.scorecard?.length).map(name=>`<tr><td><button class="row-button" type="button" data-course="${escape(name)}">${escape(name)}</button></td><td style="white-space:normal;min-width:210px">${escape(open.review[name]?.note||open.courses[open.matches[name]]?.qualityNote||'Exact layout lookup pending.')}</td></tr>`).join('')}</tbody></table></div><p class="subtle">${external(open.attributionUrl,open.attribution)}</p>`)}`;
  }

  function syncPage() {
    const connection=data.connection || {};
    const coverage=courseCoverage();
    const publication=data.sync.publication;
    const publicationText=publication?.status==='active'
      ? `Publication is scheduled ${publication.cadence==='weekly'?'each '+publication.weekday:'every day'} at ${publication.time} Central on the source computer. Available new data is published automatically.`
      : 'The dashboard is published from the source computer whenever an updated snapshot is available.';
    const inquiries=data.sync.providerRequests||{};
    const ghinRequest=inquiries.ghin?.status==='sent'?'A read-only access inquiry is awaiting USGA review.':'Direct developer access requires an approved USGA integration.';
    const trackmanRequest=inquiries.trackman?.status==='sent'?'A request for recurring structured exports is awaiting TrackMan support.':'TrackMan documents that customers do not receive API access.';
    const accessStatus=data.sync.accessRequest?.status;
    const accessLabel=({ support_review:'under support review',human_review:'escalated for human review',awaiting_response:'awaiting a reply',rerouted:'rerouted',bounced:'undeliverable',export_requested:'submitted, identity verification pending' })[accessStatus] || accessStatus || 'pending';
    const arccosAccessStatus=connection.auto?'Automatic sync active':connection.configured?'API connected':accessStatus==='export_requested'?'Export requested':'Approval pending';
    const sourceRows=[
      ['Arccos',arccosAccessStatus,connection.auto||connection.configured?'':'warn',`${data.sources.arccos.note} ${activeRounds().length} rounds. Data access request ${accessLabel}${data.sync.accessRequest?.date?' '+dateShort(data.sync.accessRequest.date):''}.`,data.sources.arccos.url],
      ['GHIN',data.sources.ghin.mode==='direct_import'?'History imported':'Linked index','',`${data.sources.ghin.note} Latest recorded index ${index(currentIndex()?.index)}.`,data.sources.ghin.url],
      ['TrackMan','Reports imported','',`${data.sources.trackman.note} ${data.trackman.importedShots?.length||0} additional CSV shots.`,data.sources.trackman.url],
      ['OpenGolf',coverage.available.length+' scorecards','',`Exact matches for ${coverage.matched.length} of ${coverage.names.length} played layouts. Public names and locations only are authorized for course lookups.`,data.sources.openGolf.url]
    ];
    if (publicView) {
      const sourceDates=[['Arccos',data.sources.arccos.asOf],['GHIN',currentIndex()?.date],['TrackMan',data.sources.trackman.asOf],['OpenGolf',data.openGolf.asOf]];
      return pageHeading('Data & sync','Source dates and the status of the web dashboard.') +
        `<div class="grid-2">${card('Data sources','Most recent verified or imported data',`<div class="source-list">${sourceRows.map(([name,status,type,desc,url],i)=>`<div class="source-row"><strong>${escape(name)} · ${escape(roundDate(sourceDates[i][1]))}</strong>${badge(status,type)}<p>${escape(desc)} ${external(url,'Source ↗')}</p></div>`).join('')}</div>`)}
          ${card('Round refresh','Publication from the private data source',`<div class="source-list"><div class="source-row"><strong>Arccos round retrieval</strong>${badge(connection.configured?'Connected':'Access pending',connection.configured?'':'warn')}<p>${escape(data.sync.message)}</p></div><div class="source-row"><strong>GitHub Pages</strong>${badge('Web snapshot')}<p>${escape(publicationText)} Source dates remain visible.</p></div><div class="source-row"><strong>GHIN handicap</strong>${badge('Official records','warn')}<p>${escape(ghinRequest)} Member-supplied score histories and official revision reports can be imported. ${external('https://vsga.org/knowledge/how-can-a-3rd-party-a','USGA access program ↗')}</p></div><div class="source-row"><strong>TrackMan</strong>${badge('Export import')}<p>${escape(trackmanRequest)} Shot reports upload to TrackMan automatically and CSV files can be imported into this dashboard. ${external('https://support.trackmangolf.com/hc/en-us/articles/12985883274139-Shot-Analysis-How-To-Export-A-CSV-File-From-TPS','TrackMan CSV export ↗')}</p></div></div><p class="subtle">Last API sync · ${escape(timeStamp(data.sync.lastSuccessful))}<br>Last file import · ${escape(timeStamp(data.sync.lastImport))}</p>`)}
          </div>`;
    }
    const importHelp = live ? 'CSV and JSON imports are stored locally. TrackMan CSV files with ambiguous units require a date and explicit units.' : 'This standalone dashboard contains the latest saved data. Open the private local app at 127.0.0.1:4174 to import files and synchronize approved connections.';
    return pageHeading('Data & sync','Source coverage, import new golf data and monitor the after-round update connection.') +
      `<div class="grid-2">
        ${card('Connected sources','Verified coverage',`<div class="source-list">${sourceRows.map(([name,status,type,desc,url])=>`<div class="source-row"><strong>${escape(name)}</strong>${badge(status,type)}<p>${escape(desc)} ${external(url,'Source ↗')}</p></div>`).join('')}</div>`)}
        ${card('Automatic round updates','Arccos access and local service status',`
          <div class="source-list"><div class="source-row"><strong>Arccos OAuth</strong>${badge(connection.configured?'Connected':'Awaiting access',connection.configured?'':'warn')}<p>${escape(data.sync.message)}</p></div>
          <div class="source-row"><strong>Completed-round notifications</strong>${badge(connection.webhookReady?'Secret configured':'Awaiting setup',connection.webhookReady?'':'warn')}<p>Approved HTTPS webhook registration receives completed rounds and edits. The local app also checks completed rounds every 15 minutes when refreshable credentials are available.</p></div>
          <div class="source-row"><strong>GHIN handicap</strong>${badge(data.ghinScores?.length?'History available':'Import needed','warn')}<p>${escape(ghinRequest)} Official handicap revisions and posted score history can be imported.</p></div>
          <div class="source-row"><strong>TrackMan sessions</strong>${badge('Export import')}<p>${escape(trackmanRequest)} Exported shot CSV files can be imported below.</p></div>
          <div class="source-row"><strong>Local inbox and publication</strong>${badge(live?'Running':'Local app required',live?'':'warn')}<p>CSV and JSON files placed in data/inbox are imported when the local service runs. ${escape(publicationText)}</p></div></div>
          <div class="link-row">${live&&connection.canConnect&&!connection.configured?'<a class="button" href="/oauth/arccos/start">Connect Arccos</a>':''}<button type="button" class="button" id="sync-now" ${!live||!connection.configured?'disabled':''}>Sync Arccos now</button><button class="button secondary" type="button" id="refresh-data" ${live?'':'disabled'}>Reload data</button></div>
          <p class="subtle">Last API sync · ${escape(timeStamp(data.sync.lastSuccessful))}<br>Last file import · ${escape(timeStamp(data.sync.lastImport))}</p>
          ${connection.error?`<p class="notice warn">${escape(connection.error)}</p>`:''}
          `) }
      </div>
      ${card('Import a session or score history',importHelp,`<form id="import-form"><div class="field"><label for="import-file">Choose a CSV or JSON file</label><input id="import-file" name="file" type="file" accept=".csv,.json,text/csv,application/json" ${live?'':'disabled'} required></div><div class="controls" style="margin-top:12px"><div class="field"><label for="tm-date">TrackMan session date</label><input id="tm-date" name="tm-date" type="date" ${live?'':'disabled'}></div><div class="field"><label for="tm-distance">Distance unit (if absent)</label><select id="tm-distance" name="tm-distance" ${live?'':'disabled'}><option value="">Use file header</option><option value="yards">Yards</option><option value="meters">Metres</option></select></div><div class="field"><label for="tm-speed">Speed unit (if absent)</label><select id="tm-speed" name="tm-speed" ${live?'':'disabled'}><option value="">Use file header</option><option value="mph">mph</option><option value="mps">m/s</option></select></div></div><button class="button" type="submit" ${live?'':'disabled'}>Import file</button><p id="import-result" class="subtle" aria-live="polite"></p></form>
      <details><summary>Supported CSV columns and JSON formats</summary><p class="subtle">GHIN Handicap Index revisions</p><pre class="code-sample">Date,Handicap Index</pre><p class="subtle">GHIN score history</p><pre class="code-sample">Date,Course,Holes,Adjusted Gross Score,Score Differential,Course Rating,Slope Rating</pre><p class="subtle">TrackMan shots</p><pre class="code-sample">Date,Club,Carry (yd),Total (yd),Club Speed (mph),Ball Speed (mph),Spin Rate,Side (yd)</pre><p class="subtle">Outdoor round records</p><pre class="code-sample">Date,Course,Holes,Score,Vs Par,SG,Arccos ID</pre><p class="subtle">JSON accepts rounds, handicapHistory, ghinScores, clubs, trackmanShots, and roundDetails. Repeat imports update matching records.</p></details>
      <div class="link-row">${external('https://support.trackmangolf.com/hc/en-us/articles/12985883274139-Shot-Analysis-How-To-Export-A-CSV-File-From-TPS','TrackMan CSV export instructions')}${external('https://api.arccosgolf.com/swagger','Arccos official API documentation')}</div>`)}
      <p class="subtle">This dashboard is stored in your local golf workspace. Data from the golf providers is dated separately. A local file snapshot remains readable whenever the local service is unavailable.</p>`;
  }

  const views={overview,rounds:roundsPage,bag:bagPage,practice:practicePage,courses:coursesPage,sync:syncPage};
  function currentPage() {
    const page=location.hash.substring(1).split('?')[0];
    return Object.hasOwn(views,page)?page:'overview';
  }
  function render() {
    const page=currentPage();
    document.getElementById('breadcrumb').textContent=pageNames[page].toUpperCase();
    document.querySelectorAll('.nav a').forEach(link=>{
      const active=link.dataset.page===page;
      link.classList.toggle('active',active);
      if(active) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    });
    const connection=data.connection||{}, indicator=document.getElementById('connection-indicator');
    indicator.classList.toggle('pending',!connection.configured);
    indicator.innerHTML='<span></span>'+(publicView?'Web snapshot':connection.auto?'Auto sync':connection.configured?'Connected':live?'API pending':'Snapshot');
    main.innerHTML=views[page]();
  }
  function navigate(page) {
    if(!Object.hasOwn(views,page)) return;
    if(currentPage()===page) { render(); main.scrollIntoView({block:'start'}); return; }
    location.hash=page;
  }
  function selectCourse(name) {
    ui.course=name; ui.tee=''; ui.hole=5; ui.candidates=[]; ui.courseQuery='';
    render();
    main.scrollIntoView({block:'start'});
  }
  async function request(path, body) {
    const response=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const object=await response.json();
    if(!response.ok) throw new Error(object.error||`Request failed (${response.status}).`);
    return object;
  }
  async function refresh({ renderPage=true }={}) {
    if(!live) return;
    data=await request('/api/data');
    if(renderPage) render();
  }
  async function runAction(button, action) {
    if(!live||!button||button.disabled) return;
    button.disabled=true;
    try { await action(); }
    catch(error) { toast(error.message); }
    finally { button.disabled=false; }
  }

  document.addEventListener('click',event=>{
    const target=event.target.closest('button');
    if(!target) return;
    if(target.dataset.nav) navigate(target.dataset.nav);
    else if(target.dataset.period) {
      ui.period=target.dataset.period==='all'?'all':Number(target.dataset.period);
      render();
    } else if(target.dataset.round) {
      ui.detailId=target.dataset.round;
      if(currentPage()==='rounds') {
        render();
        document.getElementById('detail-region')?.scrollIntoView({block:'start'});
      } else navigate('rounds');
    } else if(target.hasAttribute('data-close-detail')) {
      ui.detailId=null; render();
    } else if(target.dataset.course) selectCourse(target.dataset.course);
    else if(target.dataset.hole) {
      ui.hole=Number(target.dataset.hole);
      render();
    } else if(target.hasAttribute('data-course-search')) {
      runAction(target,async()=>{
        ui.courseQuery=document.getElementById('course-search').value.trim();
        const result=await request('/api/courses/search',{query:ui.courseQuery});
        ui.candidates=result.courses||[];
        render();
        if(!ui.candidates.length) toast('No public scorecards found for that name.');
      });
    } else if(target.dataset.match) {
      runAction(target,async()=>{
        const result=await request('/api/courses/match',{course:ui.course,id:target.dataset.match});
        ui.candidates=[]; ui.tee='';
        await refresh();
        toast(`Matched ${result.course.name}.`);
      });
    } else if(target.id==='sync-now') {
      runAction(target,async()=>{const result=await request('/api/sync',{});await refresh();toast(result.message);});
    } else if(target.id==='refresh-data') {
      runAction(target,async()=>{await refresh();toast('Latest local data loaded.');});
    }
  });
  main.addEventListener('input',event=>{
    if(event.target.id==='round-search') {
      ui.roundQuery=event.target.value;
      document.getElementById('round-table').innerHTML=roundTable();
    }
  });
  main.addEventListener('change',event=>{
    const target=event.target;
    if(target.id==='round-filter') {
      ui.roundFilter=target.value;
      document.getElementById('round-table').innerHTML=roundTable();
    } else if(target.id==='course-select') selectCourse(target.value);
    else if(target.id==='tee-select') {ui.tee=target.value;render();}
  });
  main.addEventListener('submit',event=>{
    if(event.target.id!=='import-form') return;
    event.preventDefault();
    const file=document.getElementById('import-file').files[0];
    if(!file) return;
    const options={
      trackmanDate:document.getElementById('tm-date').value,
      trackmanDistanceUnit:document.getElementById('tm-distance').value,
      trackmanSpeedUnit:document.getElementById('tm-speed').value
    };
    runAction(event.submitter,async()=>{
      const result=await request('/api/import',{filename:file.name,text:await file.text(),options});
      await refresh();
      const message=`Imported ${result.added} new and ${result.revised} revised records.`;
      document.getElementById('import-result').textContent=message;
      toast(message);
    });
  });
  window.addEventListener('hashchange',()=>{render();window.scrollTo(0,0);});
  render();
  if(live) {
    refresh().catch(error=>toast('Local data refresh unavailable: '+error.message));
    // Refresh a visible view following an automatic import or synchronization.
    setInterval(async()=>{
      if(document.hidden || currentPage()==='sync' || currentPage()==='courses') return;
      try {
        const updated=await request('/api/data');
        const changed=updated.sync.lastSuccessful!==data.sync.lastSuccessful || updated.sync.lastImport!==data.sync.lastImport || updated.rounds.length!==data.rounds.length;
        data=updated;
        if(changed && !['INPUT','SELECT'].includes(document.activeElement?.tagName)) render();
      } catch { /* Existing snapshot stays readable during an intermittent local service interruption. */ }
    },30000);
  }
})();
