import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'code-front-braga';
const TOKEN = process.env.METRICS_TOKEN || process.env.GITHUB_TOKEN || '';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'generated');

const THEMES = {
  dark: {
    bg: '#070c12',
    panel: '#0c141d',
    panelBorder: '#1e293b',
    divider: '#1e293b',
    text: '#f1f5f9',
    subtext: '#cbd5e1',
    muted: '#64748b',
    accent: '#22d3ee',
    accentSoft: '#164e63',
    barTrack: '#1e293b',
    langPalette: ['#22d3ee', '#38bdf8', '#94a3b8', '#475569'],
  },
  light: {
    bg: '#f8fafc',
    panel: '#ffffff',
    panelBorder: '#cbd5e1',
    divider: '#e2e8f0',
    text: '#0f172a',
    subtext: '#334155',
    muted: '#64748b',
    accent: '#0891b2',
    accentSoft: '#cffafe',
    barTrack: '#e2e8f0',
    langPalette: ['#0891b2', '#22d3ee', '#64748b', '#94a3b8'],
  },
};

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatNumber(num) {
  return new Intl.NumberFormat('pt-BR').format(num);
}

function formatDatePtBr(date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Bahia',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

function computeTenure(createdAtIso, now) {
  const start = new Date(createdAtIso);
  let years = now.getUTCFullYear() - start.getUTCFullYear();
  let months = now.getUTCMonth() - start.getUTCMonth();
  let days = now.getUTCDate() - start.getUTCDate();

  if (days < 0) {
    months -= 1;
    const prevMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    days += prevMonthEnd.getUTCDate();
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? 'ano' : 'anos'}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? 'mês' : 'meses'}`);
  if (years === 0 && months === 0) parts.push(`${days} dias`);
  return parts.join(' e ');
}

function buildHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'devbraga-profile-card',
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }
  return headers;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: buildHeaders() });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchAllRepos() {
  const repos = [];
  let page = 1;
  while (page <= 5) {
    const batch = await fetchJson(
      `https://api.github.com/users/${USERNAME}/repos?per_page=100&page=${page}&sort=updated`,
    );
    if (!Array.isArray(batch) || batch.length === 0) break;
    repos.push(...batch);
    if (batch.length < 100) break;
    page += 1;
  }
  return repos;
}

async function fetchContributionsLastYear() {
  if (!TOKEN) return null;
  try {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        ...buildHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `query($login: String!) {
          user(login: $login) {
            contributionsCollection {
              contributionCalendar {
                totalContributions
              }
            }
          }
        }`,
        variables: { login: USERNAME },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const total = json?.data?.user?.contributionsCollection?.contributionCalendar?.totalContributions;
    return typeof total === 'number' ? total : null;
  } catch {
    return null;
  }
}

function computeTopLanguages(repos) {
  const counts = new Map();
  for (const repo of repos) {
    if (repo.fork || !repo.language) continue;
    counts.set(repo.language, (counts.get(repo.language) || 0) + 1);
  }
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return [];

  const top = entries.slice(0, 4).map(([name, count]) => ({
    name,
    pct: Math.max(1, Math.round((count / total) * 100)),
  }));
  return top;
}

function renderCardSvg(data, themeName) {
  const t = THEMES[themeName];
  const specs = [
    ['Cargo', 'Frontend / Tech Lead Pleno'],
    ['Local', 'Lauro de Freitas, BA'],
    ['Principal', 'Next.js · React · TypeScript'],
    ['Dados', 'Prisma · PostgreSQL'],
    ['Qualidade', 'Zod · Better Auth · RHF'],
    ['UI', 'Tailwind CSS · shadcn/ui'],
    ['No GitHub', data.tenure],
  ];

  const specRows = specs
    .map(([label, value], i) => {
      const y = 96 + i * 30;
      return `
    <text x="34" y="${y}" fill="${t.muted}" font-family="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif" font-size="11.5" font-weight="500">${escapeXml(label)}</text>
    <text x="128" y="${y}" fill="${t.subtext}" font-family="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600">${escapeXml(value)}</text>`;
    })
    .join('');

  const metricLabel = data.contributions !== null ? 'Contribuições (12m)' : 'Repos próprios';
  const metricValue =
    data.contributions !== null
      ? formatNumber(data.contributions)
      : formatNumber(data.ownedRepos);

  const kpis = [
    { label: 'Repositórios', value: formatNumber(data.publicRepos), x: 458, y: 74 },
    { label: 'Estrelas', value: formatNumber(data.stars), x: 636, y: 74 },
    { label: 'Seguidores', value: formatNumber(data.followers), x: 458, y: 150 },
    { label: metricLabel, value: metricValue, x: 636, y: 150 },
  ];

  const kpiCards = kpis
    .map(
      (kpi) => `
    <g>
      <rect x="${kpi.x}" y="${kpi.y}" width="166" height="64" rx="10" fill="${t.panel}" stroke="${t.panelBorder}" stroke-width="1"/>
      <text x="${kpi.x + 14}" y="${kpi.y + 23}" fill="${t.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" letter-spacing="0.4">${escapeXml(kpi.label.toUpperCase())}</text>
      <text x="${kpi.x + 14}" y="${kpi.y + 49}" fill="${t.text}" font-family="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="700" letter-spacing="-0.5">${escapeXml(kpi.value)}</text>
    </g>`,
    )
    .join('');

  const barWidth = 344;
  let barX = 458;
  const barSegments = data.languages
    .map((lang, idx) => {
      const segW =
        idx === data.languages.length - 1
          ? Math.max(0, 458 + barWidth - barX)
          : Math.round((lang.pct / 100) * barWidth);
      const color = t.langPalette[idx % t.langPalette.length];
      const rect = `<rect x="${barX}" y="252" width="${segW}" height="8" fill="${color}"/>`;
      barX += segW;
      return rect;
    })
    .join('');

  const langLegend = data.languages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const lx = 458 + col * 176;
      const ly = 280 + row * 20;
      const color = t.langPalette[idx % t.langPalette.length];
      return `
      <circle cx="${lx + 5}" cy="${ly - 4}" r="4" fill="${color}"/>
      <text x="${lx + 15}" y="${ly}" fill="${t.subtext}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11">${escapeXml(lang.name)} <tspan fill="${t.muted}">${lang.pct}%</tspan></text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="328" viewBox="0 0 840 328" fill="none" role="img" aria-label="Resumo técnico e métricas de ${escapeXml(USERNAME)}">
  <defs>
    <clipPath id="lang-bar">
      <rect x="458" y="252" width="${barWidth}" height="8" rx="4"/>
    </clipPath>
  </defs>

  <rect x="0.75" y="0.75" width="838.5" height="326.5" rx="14" fill="${t.bg}" stroke="${t.panelBorder}" stroke-width="1.2"/>

  <!-- Top bar -->
  <line x1="0" y1="48" x2="840" y2="48" stroke="${t.divider}" stroke-width="1"/>
  <circle cx="28" cy="24" r="4" fill="${t.accent}"/>
  <text x="42" y="28" fill="${t.text}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12" font-weight="600" letter-spacing="0.8">PROFILE.SPEC</text>
  <text x="150" y="28" fill="${t.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11.5">/ ${escapeXml(USERNAME)}</text>
  <text x="812" y="28" text-anchor="end" fill="${t.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11">atualizado em ${escapeXml(data.updatedAt)}</text>

  <!-- Vertical separator -->
  <line x1="432" y1="68" x2="432" y2="300" stroke="${t.divider}" stroke-width="1"/>

  <!-- Left column: Spec sheet -->
  <text x="34" y="68" fill="${t.accent}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="600" letter-spacing="1.2">VISÃO GERAL</text>
  ${specRows}

  <!-- Right column: KPIs -->
  ${kpiCards}

  <!-- Languages bar -->
  <text x="458" y="242" fill="${t.accent}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="600" letter-spacing="1.2">LINGUAGENS NOS REPOS PÚBLICOS</text>
  <rect x="458" y="252" width="${barWidth}" height="8" rx="4" fill="${t.barTrack}"/>
  <g clip-path="url(#lang-bar)">
    ${barSegments}
  </g>
  ${langLegend}
</svg>
`;
}

async function main() {
  const now = new Date();
  const [user, repos, contributions] = await Promise.all([
    fetchJson(`https://api.github.com/users/${USERNAME}`),
    fetchAllRepos(),
    fetchContributionsLastYear(),
  ]);

  const stars = repos.reduce((sum, repo) => sum + (repo.stargazers_count || 0), 0);
  const ownedRepos = repos.filter((repo) => !repo.fork).length;
  const languages = computeTopLanguages(repos);

  const data = {
    publicRepos: user.public_repos ?? repos.length,
    ownedRepos,
    stars,
    followers: user.followers ?? 0,
    contributions,
    tenure: computeTenure(user.created_at, now),
    languages: languages.length > 0 ? languages : [{ name: 'TypeScript', pct: 100 }],
    updatedAt: formatDatePtBr(now),
  };

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'profile-card-dark.svg'), renderCardSvg(data, 'dark'), 'utf8');
  writeFileSync(join(OUT_DIR, 'profile-card-light.svg'), renderCardSvg(data, 'light'), 'utf8');

  console.log('Generated profile cards:', data);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
