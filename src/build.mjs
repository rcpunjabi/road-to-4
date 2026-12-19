import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ROOT, readCourses, readDashboard } from './store.mjs';

export async function dashboardData(dir = DATA_DIR) {
  const [dashboard, openGolf] = await Promise.all([readDashboard(dir), readCourses(dir)]);
  return { ...dashboard, openGolf, generatedAt: new Date().toISOString() };
}

export async function writeDashboard(data, destination) {
  const [template, styles, script] = await Promise.all([
    readFile(join(ROOT, 'src', 'dashboard.html'), 'utf8'),
    readFile(join(ROOT, 'src', 'dashboard.css'), 'utf8'), readFile(join(ROOT, 'src', 'dashboard.js'), 'utf8')
  ]);
  const safeData = JSON.stringify(data).replace(/</g, '\\u003c');
  let html = template.replace('/* DASHBOARD_CSS */', () => styles)
    .replace('/* DASHBOARD_DATA */', () => safeData)
    .replace('/* DASHBOARD_JS */', () => script);
  if (data.publicSnapshot) {
    html = html.replace('<title>Road to 4 · Ryan\'s golf performance</title>', '<meta name="robots" content="noindex,nofollow">\n  <title>Road to 4 · Golf performance</title>')
      .replace("RYAN'S GOLF", 'GOLF PERFORMANCE')
      .replace('<span class="avatar">RP</span><span><strong>Ryan P.</strong>', '<span class="avatar">R</span><span><strong>Golf performance</strong>')
      .replace('Private golf dashboard', 'Web performance snapshot');
  }
  await mkdir(dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, html, { mode: 0o600 }); await rename(temporary, destination); }
  finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  return destination;
}

export async function buildDashboard(dir = DATA_DIR, destination = join(ROOT, 'road-to-4.html')) {
  return writeDashboard(await dashboardData(dir), destination);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Dashboard built: ${await buildDashboard()}`);
}
