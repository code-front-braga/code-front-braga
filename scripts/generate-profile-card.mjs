import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'code-front-braga';
const TOKEN = process.env.METRICS_TOKEN || process.env.GITHUB_TOKEN || '';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'generated');

const FONT_SANS =
  "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif";
const FONT_MONO =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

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
    badgeBg: '#0b2530',
    badgeBorder: '#155e75',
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
    badgeBg: '#ecfeff',
    badgeBorder: '#a5f3fc',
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

function computeTenureParts(createdAtIso, now) {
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

  const totalMonths = years * 12 + months;
  const parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? 'ano' : 'anos'}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? 'mês' : 'meses'}`);
  if (years === 0 && months === 0) parts.push(`${days} dias`);
  return { label: parts.join(' e '), totalMonths, years };
}

function computeStreaks(weeks) {
  const days = [];
  for (const week of weeks || []) {
    for (const day of week.contributionDays || []) {
      days.push(day);
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));

  let best = 0;
  let running = 0;
  for (const day of days) {
    if (day.contributionCount > 0) {
      running += 1;
      if (running > best) best = running;
    } else {
      running = 0;
    }
  }

  let current = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    const count = days[i].contributionCount;
    if (count > 0) {
      current += 1;
    } else if (i === days.length - 1) {
      // Allow today to have 0 commits so far without resetting yesterday's streak.
      continue;
    } else {
      break;
    }
  }

  return { current, best };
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

async function fetchGraphQLStats() {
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
            pullRequests { totalCount }
            issues { totalCount }
            repositoriesContributedTo { totalCount }
            contributionsCollection {
              totalCommitContributions
              totalPullRequestContributions
              totalIssueContributions
              totalPullRequestReviewContributions
              restrictedContributionsCount
              contributionCalendar {
                totalContributions
                weeks {
                  contributionDays {
                    date
                    contributionCount
                  }
                }
              }
            }
          }
        }`,
        variables: { login: USERNAME },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const user = json?.data?.user;
    if (!user) return null;
    const cc = user.contributionsCollection;
    const cal = cc?.contributionCalendar;
    const streaks = computeStreaks(cal?.weeks);

    return {
      contributions: cal?.totalContributions ?? null,
      commitsYear: cc?.totalCommitContributions ?? 0,
      prsYear: cc?.totalPullRequestContributions ?? 0,
      prsTotal: user.pullRequests?.totalCount ?? 0,
      issuesYear: cc?.totalIssueContributions ?? 0,
      issuesTotal: user.issues?.totalCount ?? 0,
      reviewsYear: cc?.totalPullRequestReviewContributions ?? 0,
      contributedRepos: user.repositoriesContributedTo?.totalCount ?? 0,
      currentStreak: streaks.current,
      bestStreak: streaks.best,
    };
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
  if (total === 0) return { top: [], totalCount: 0 };

  return {
    top: entries.slice(0, 4).map(([name, count]) => ({
      name,
      pct: Math.max(1, Math.round((count / total) * 100)),
    })),
    totalCount: entries.length,
  };
}

function tierFor(value, thresholds) {
  const labels = ['Iniciante', 'Bronze', 'Prata', 'Ouro', 'Platina'];
  let level = 0;
  for (let i = 0; i < thresholds.length; i += 1) {
    if (value >= thresholds[i]) level = i + 1;
  }
  const next = thresholds[level] ?? thresholds[thresholds.length - 1];
  const prev = level === 0 ? 0 : thresholds[level - 1];
  const progress =
    level >= thresholds.length
      ? 1
      : Math.max(0.06, Math.min(1, (value - prev) / Math.max(1, next - prev)));
  return {
    tier: labels[Math.min(level, labels.length - 1)],
    progress,
  };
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
    ['No GitHub', data.tenure.label],
  ];

  const specRows = specs
    .map(([label, value], i) => {
      const y = 96 + i * 30;
      return `
    <text x="34" y="${y}" fill="${t.muted}" font-family="${FONT_SANS}" font-size="11.5" font-weight="500">${escapeXml(label)}</text>
    <text x="128" y="${y}" fill="${t.subtext}" font-family="${FONT_SANS}" font-size="12.5" font-weight="600">${escapeXml(value)}</text>`;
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
      <text x="${kpi.x + 14}" y="${kpi.y + 23}" fill="${t.muted}" font-family="${FONT_MONO}" font-size="10.5" letter-spacing="0.4">${escapeXml(kpi.label.toUpperCase())}</text>
      <text x="${kpi.x + 14}" y="${kpi.y + 49}" fill="${t.text}" font-family="${FONT_SANS}" font-size="22" font-weight="700" letter-spacing="-0.5">${escapeXml(kpi.value)}</text>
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
      <text x="${lx + 15}" y="${ly}" fill="${t.subtext}" font-family="${FONT_MONO}" font-size="11">${escapeXml(lang.name)} <tspan fill="${t.muted}">${lang.pct}%</tspan></text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="328" viewBox="0 0 840 328" fill="none" role="img" aria-label="Resumo técnico e métricas de ${escapeXml(USERNAME)}">
  <defs>
    <clipPath id="lang-bar">
      <rect x="458" y="252" width="${barWidth}" height="8" rx="4"/>
    </clipPath>
  </defs>

  <rect x="0.75" y="0.75" width="838.5" height="326.5" rx="14" fill="${t.bg}" stroke="${t.panelBorder}" stroke-width="1.2"/>

  <line x1="0" y1="48" x2="840" y2="48" stroke="${t.divider}" stroke-width="1"/>
  <circle cx="28" cy="24" r="4" fill="${t.accent}"/>
  <text x="42" y="28" fill="${t.text}" font-family="${FONT_MONO}" font-size="12" font-weight="600" letter-spacing="0.8">PROFILE.SPEC</text>
  <text x="150" y="28" fill="${t.muted}" font-family="${FONT_MONO}" font-size="11.5">/ ${escapeXml(USERNAME)}</text>
  <text x="812" y="28" text-anchor="end" fill="${t.muted}" font-family="${FONT_MONO}" font-size="11">atualizado em ${escapeXml(data.updatedAt)}</text>

  <line x1="432" y1="68" x2="432" y2="300" stroke="${t.divider}" stroke-width="1"/>

  <text x="34" y="68" fill="${t.accent}" font-family="${FONT_MONO}" font-size="10.5" font-weight="600" letter-spacing="1.2">VISÃO GERAL</text>
  ${specRows}

  ${kpiCards}

  <text x="458" y="242" fill="${t.accent}" font-family="${FONT_MONO}" font-size="10.5" font-weight="600" letter-spacing="1.2">LINGUAGENS NOS REPOS PÚBLICOS</text>
  <rect x="458" y="252" width="${barWidth}" height="8" rx="4" fill="${t.barTrack}"/>
  <g clip-path="url(#lang-bar)">
    ${barSegments}
  </g>
  ${langLegend}
</svg>
`;
}

function renderAchievementsSvg(data, themeName) {
  const t = THEMES[themeName];
  const g = data.graphql;
  const totalContribs = g?.contributions ?? 0;
  const prsTotal = g?.prsTotal ?? 0;
  const bestStreak = g?.bestStreak ?? 0;
  const currentStreak = g?.currentStreak ?? 0;
  const reviewsAndIssues = (g?.reviewsYear ?? 0) + (g?.issuesTotal ?? 0);

  const items = [
    {
      title: 'Constância',
      subtitle: `${formatNumber(totalContribs)} contribuições nos últimos 12m`,
      ...tierFor(totalContribs, [100, 500, 1000, 2000]),
    },
    {
      title: 'Pull Requests',
      subtitle: `${formatNumber(prsTotal)} PRs abertos no histórico`,
      ...tierFor(prsTotal, [5, 25, 75, 150]),
    },
    {
      title: 'Sequência',
      subtitle: `Recorde ${bestStreak}d · atual ${currentStreak}d (12m)`,
      ...tierFor(bestStreak, [3, 7, 14, 30]),
    },
    {
      title: 'Construtor',
      subtitle: `${formatNumber(data.publicRepos)} repositórios públicos`,
      ...tierFor(data.publicRepos, [3, 10, 20, 40]),
    },
    {
      title: 'Colaboração',
      subtitle: `${formatNumber(reviewsAndIssues)} issues & reviews`,
      ...tierFor(reviewsAndIssues, [5, 20, 60, 120]),
    },
    {
      title: 'Poliglota',
      subtitle: `${data.languageCount} linguagens nos repos públicos`,
      ...tierFor(data.languageCount, [2, 4, 6, 9]),
    },
    {
      title: 'Reconhecimento',
      subtitle: `${formatNumber(data.stars)} estrelas · ${formatNumber(data.followers)} seguidores`,
      ...tierFor(data.stars + data.followers, [5, 15, 40, 100]),
    },
    {
      title: 'Veterano',
      subtitle: `${data.tenure.label} no GitHub`,
      ...tierFor(data.tenure.totalMonths, [6, 18, 36, 60]),
    },
  ];

  const cardW = 382;
  const cardH = 68;
  const gapX = 20;
  const gapY = 14;
  const startX = 28;
  const startY = 66;
  const trackW = 350;

  const cards = items
    .map((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = startX + col * (cardW + gapX);
      const y = startY + row * (cardH + gapY);
      const fillW = Math.max(8, Math.round(item.progress * trackW));
      return `
    <g>
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="10" fill="${t.panel}" stroke="${t.panelBorder}" stroke-width="1"/>
      <text x="${x + 16}" y="${y + 26}" fill="${t.text}" font-family="${FONT_SANS}" font-size="13.5" font-weight="600">${escapeXml(item.title)}</text>
      <rect x="${x + cardW - 78}" y="${y + 12}" width="62" height="20" rx="10" fill="${t.badgeBg}" stroke="${t.badgeBorder}" stroke-width="0.9"/>
      <text x="${x + cardW - 47}" y="${y + 25.5}" text-anchor="middle" fill="${t.accent}" font-family="${FONT_MONO}" font-size="10" font-weight="600">${escapeXml(item.tier.toUpperCase())}</text>
      <text x="${x + 16}" y="${y + 45}" fill="${t.muted}" font-family="${FONT_SANS}" font-size="11.5" font-weight="500">${escapeXml(item.subtitle)}</text>
      <rect x="${x + 16}" y="${y + 54}" width="${trackW}" height="4" rx="2" fill="${t.barTrack}"/>
      <rect x="${x + 16}" y="${y + 54}" width="${fillW}" height="4" rx="2" fill="${t.accent}"/>
    </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="404" viewBox="0 0 840 404" fill="none" role="img" aria-label="Conquistas e marcos de ${escapeXml(USERNAME)} no GitHub">
  <rect x="0.75" y="0.75" width="838.5" height="402.5" rx="14" fill="${t.bg}" stroke="${t.panelBorder}" stroke-width="1.2"/>

  <line x1="0" y1="48" x2="840" y2="48" stroke="${t.divider}" stroke-width="1"/>
  <circle cx="28" cy="24" r="4" fill="${t.accent}"/>
  <text x="42" y="28" fill="${t.text}" font-family="${FONT_MONO}" font-size="12" font-weight="600" letter-spacing="0.8">ACHIEVEMENTS</text>
  <text x="150" y="28" fill="${t.muted}" font-family="${FONT_MONO}" font-size="11.5">/ marcos no GitHub</text>
  <text x="812" y="28" text-anchor="end" fill="${t.muted}" font-family="${FONT_MONO}" font-size="11">atualizado em ${escapeXml(data.updatedAt)}</text>

  ${cards}
</svg>
`;
}

async function main() {
  const now = new Date();
  const [user, repos, graphql] = await Promise.all([
    fetchJson(`https://api.github.com/users/${USERNAME}`),
    fetchAllRepos(),
    fetchGraphQLStats(),
  ]);

  const stars = repos.reduce((sum, repo) => sum + (repo.stargazers_count || 0), 0);
  const ownedRepos = repos.filter((repo) => !repo.fork).length;
  const { top: languages, totalCount: languageCount } = computeTopLanguages(repos);

  const data = {
    publicRepos: user.public_repos ?? repos.length,
    ownedRepos,
    stars,
    followers: user.followers ?? 0,
    contributions: graphql?.contributions ?? null,
    graphql,
    tenure: computeTenureParts(user.created_at, now),
    languages: languages.length > 0 ? languages : [{ name: 'TypeScript', pct: 100 }],
    languageCount: Math.max(languageCount, languages.length || 1),
    updatedAt: formatDatePtBr(now),
  };

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, 'profile-card-dark.svg'), renderCardSvg(data, 'dark'), 'utf8');
  writeFileSync(join(OUT_DIR, 'profile-card-light.svg'), renderCardSvg(data, 'light'), 'utf8');
  writeFileSync(
    join(OUT_DIR, 'achievements-dark.svg'),
    renderAchievementsSvg(data, 'dark'),
    'utf8',
  );
  writeFileSync(
    join(OUT_DIR, 'achievements-light.svg'),
    renderAchievementsSvg(data, 'light'),
    'utf8',
  );

  console.log('Generated profile cards and achievements:', {
    publicRepos: data.publicRepos,
    stars: data.stars,
    followers: data.followers,
    contributions: data.contributions,
    tenure: data.tenure.label,
    languageCount: data.languageCount,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
