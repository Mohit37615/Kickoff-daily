// ================= HELPERS =================
const $ = (id) => document.getElementById(id);

// Makes text safe to put inside HTML
function esc(text) {
  return String(text == null ? "" : text).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

// Reads a data file. Gives back null if it is missing.
async function loadJSON(path) {
  try {
    const response = await fetch(path + "?v=" + Date.now());
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    return null;
  }
}

function timeAgo(seconds) {
  if (!seconds) return "";
  const diff = Date.now() / 1000 - seconds;
  if (diff < 3600) return Math.max(1, Math.round(diff / 60)) + "m ago";
  if (diff < 86400) return Math.round(diff / 3600) + "h ago";
  return Math.round(diff / 86400) + "d ago";
}

// BBC photos come small. Ask for a bigger copy and fall back if it fails.
function bigImage(url) {
  return (url || "").replace(/\/ace\/standard\/\d+\//, "/ace/standard/976/");
}

function picture(url, cls) {
  if (!url) return `<div class="${cls} ph"></div>`;
  const fallback = esc(url);
  return `<img class="${cls}" src="${esc(bigImage(url))}" alt="" loading="lazy"
    onerror="if(this.dataset.f!=='1'){this.dataset.f='1';this.src='${fallback}'}else{this.style.display='none'}">`;
}

function logo(url) {
  return url ? `<img class="logo" src="${esc(url)}" alt="" loading="lazy" onerror="this.style.display='none'">` : "";
}

// ================= HEADER AND FOOTER =================
const PAGES = [
  ["home", "Home", "index.html"],
  ["international", "International", "international.html"],
  ["club", "Club", "club.html"],
  ["leagues", "Leagues", "leagues.html"],
  ["scores", "Scores", "scores.html"]
];

function buildHeader() {
  const page = document.body.dataset.page === "team" ? "leagues" : document.body.dataset.page;
  const links = PAGES.map(function (p) {
    return `<a href="${p[2]}" class="${p[0] === page ? "on" : ""}">${p[1]}</a>`;
  }).join("");
  $("site-header").innerHTML = `
    <header class="topbar">
      <a class="brand" href="index.html">KICKOFF<span>DAILY</span></a>
      <nav>${links}</nav>
    </header>`;
}

function buildFooter(news) {
  const updated = news && news.updated ? "News last updated: " + esc(news.updated) + ". " : "";
  $("site-footer").innerHTML = `<footer>${updated}Headlines from BBC Sport, Sky Sports, The Guardian and ESPN. Click a story to read it on the original site.</footer>`;
}

// ================= NEWS =================
function newsCard(item) {
  return `
    <a class="card" href="${esc(item.link)}" target="_blank" rel="noopener">
      <div class="thumb">${picture(item.image, "thumb-img")}<span class="chip">${esc(item.source || "")}</span></div>
      <div class="card-body">
        <h3>${esc(item.title)}</h3>
        <p>${esc(item.summary)}</p>
        <span class="meta">${timeAgo(item.time)}</span>
      </div>
    </a>`;
}

function showNews(list, boxId) {
  const box = $(boxId);
  if (!box) return;
  box.innerHTML = list && list.length
    ? list.map(newsCard).join("")
    : `<p class="empty" style="grid-column:1/-1">No stories yet. Check back soon.</p>`;
}

// ================= TOP STORY SLIDER =================
function buildHero(items) {
  const box = $("hero");
  if (!box) return;
  if (!items.length) { box.remove(); return; }

  const slides = items.map(function (it, i) {
    return `
      <a class="slide${i === 0 ? " on" : ""}" href="${esc(it.link)}" target="_blank" rel="noopener">
        ${picture(it.image, "slide-bg")}
        <div class="slide-shade"></div>
        <div class="slide-text">
          <span class="tag">TOP STORY</span>
          <h2>${esc(it.title)}</h2>
          <p>${esc(it.summary)}</p>
          <span class="meta">${esc(it.source || "")} ${it.time ? "· " + timeAgo(it.time) : ""}</span>
        </div>
      </a>`;
  }).join("");

  const dots = items.map(function (_, i) {
    return `<button class="dot${i === 0 ? " on" : ""}" data-i="${i}" aria-label="Story ${i + 1}"></button>`;
  }).join("");

  box.innerHTML = slides +
    `<button class="arrow prev" aria-label="Previous">‹</button>
     <button class="arrow next" aria-label="Next">›</button>
     <div class="dots">${dots}</div>`;

  const slideEls = Array.from(box.querySelectorAll(".slide"));
  const dotEls = Array.from(box.querySelectorAll(".dot"));
  let current = 0;
  let timer;

  function go(n) {
    current = (n + slideEls.length) % slideEls.length;
    slideEls.forEach(function (s, i) { s.classList.toggle("on", i === current); });
    dotEls.forEach(function (d, i) { d.classList.toggle("on", i === current); });
  }
  function play() { clearInterval(timer); timer = setInterval(function () { go(current + 1); }, 6000); }

  box.querySelector(".prev").onclick = function () { go(current - 1); play(); };
  box.querySelector(".next").onclick = function () { go(current + 1); play(); };
  dotEls.forEach(function (d) { d.onclick = function () { go(Number(d.dataset.i)); play(); }; });
  box.addEventListener("mouseenter", function () { clearInterval(timer); });
  box.addEventListener("mouseleave", play);

  // Swipe on phones
  let startX = 0;
  box.addEventListener("touchstart", function (e) { startX = e.touches[0].clientX; }, { passive: true });
  box.addEventListener("touchend", function (e) {
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 50) { go(dx < 0 ? current + 1 : current - 1); play(); }
  });

  if (items.length > 1) play();
}

// ================= MATCHES =================
function localTime(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const STATUS_MAP = {
  FINISHED: "FT", IN_PLAY: "LIVE", PAUSED: "HT", SCHEDULED: "NS", TIMED: "NS",
  POSTPONED: "PST", SUSPENDED: "PST", CANCELLED: "CANC"
};

function statusInfo(m) {
  const s = STATUS_MAP[m.status] || m.status;
  if (["1H", "2H", "ET", "P", "LIVE", "BT"].indexOf(s) > -1) return { text: m.minute ? m.minute + "'" : "LIVE", live: true };
  if (s === "HT") return { text: "HT", live: true };
  if (["FT", "AET", "PEN"].indexOf(s) > -1) return { text: "FT", live: false };
  if (s === "PST") return { text: "Postponed", live: false };
  if (s === "CANC") return { text: "Cancelled", live: false };
  return { text: localTime(m.kickoff), live: false };
}

function isFinished(m) { return ["FINISHED", "FT", "AET", "PEN"].indexOf(m.status) > -1; }
function isUpcoming(m) { return ["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED", "NS", "1H", "2H", "HT"].indexOf(m.status) > -1; }

function scoreText(m) {
  return m.hs == null ? "–" : m.hs + " – " + m.as;
}

function matchRow(m) {
  const st = statusInfo(m);
  return `
    <a class="match" href="match.html?id=${encodeURIComponent(m.id)}">
      <span class="m-status${st.live ? " live" : ""}">${esc(st.text)}</span>
      <span class="m-team">${logo(m.homeLogo)}<span>${esc(m.home)}</span></span>
      <span class="m-score">${scoreText(m)}</span>
      <span class="m-team away"><span>${esc(m.away)}</span>${logo(m.awayLogo)}</span>
    </a>`;
}

function miniCard(m) {
  const st = statusInfo(m);
  return `
    <a class="mini" href="match.html?id=${encodeURIComponent(m.id)}">
      <span class="m-status${st.live ? " live" : ""}">${esc(st.text)}</span>
      <div class="row"><span>${logo(m.homeLogo)}${esc(m.home)}</span><span>${m.hs == null ? "" : m.hs}</span></div>
      <div class="row"><span>${logo(m.awayLogo)}${esc(m.away)}</span><span>${m.as == null ? "" : m.as}</span></div>
    </a>`;
}

function showScoresPage(scores) {
  const box = $("scores-list");
  if (!box) return;
  const matches = scores && scores.matches ? scores.matches : [];
  if (!matches.length) {
    box.innerHTML = `<p class="empty">No matches to show right now. Scores refresh every hour.</p>`;
    return;
  }
  const groups = {};
  matches.forEach(function (m) {
    if (!groups[m.league]) groups[m.league] = { logo: m.leagueLogo, list: [] };
    groups[m.league].list.push(m);
  });
  box.innerHTML = Object.keys(groups).map(function (name) {
    const g = groups[name];
    g.list.sort(function (a, b) { return String(a.kickoff).localeCompare(String(b.kickoff)); });
    return `<section class="league-block">
      <div class="league-head">${logo(g.logo)}${esc(name)}</div>
      ${g.list.map(matchRow).join("")}
    </section>`;
  }).join("");
}

// ================= TABLES AND LEAGUES =================
function tableHTML(rows, highlightIds, code) {
  const body = rows.map(function (r) {
    const hl = highlightIds && highlightIds.indexOf(r.teamId) > -1 ? "hl" : "";
    const name = code && r.teamId
      ? `<a href="team.html?league=${esc(code)}&team=${esc(r.teamId)}">${esc(r.team)}</a>` : esc(r.team);
    return `<tr class="${hl}">
      <td>${esc(r.rank)}</td>
      <td><div class="team-cell">${logo(r.logo)}${name}</div></td>
      <td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td>${r.gd}</td>
      <td class="pts">${r.pts}</td>
    </tr>`;
  }).join("");
  return `<div class="table-wrap"><table>
    <tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr>
    ${body}
  </table></div>`;
}

// One row for a league match (results and fixtures lists)
function leagueMatchRow(m, code) {
  const st = statusInfo({ status: m.status, kickoff: m.date, minute: m.minute });
  const day = m.date ? new Date(m.date).toLocaleDateString([], { day: "numeric", month: "short" }) : "";
  const first = st.live ? st.text : (isFinished(m) ? day + " · FT" : day);
  const centre = m.hs == null ? localTime(m.date) : m.hs + " – " + m.as;
  return `
    <a class="match" href="match.html?league=${esc(code)}&id=${esc(m.id)}">
      <span class="m-status${st.live ? " live" : ""}">${esc(first)}</span>
      <span class="m-team">${logo(m.homeLogo)}<span>${esc(m.home)}</span></span>
      <span class="m-score">${esc(centre)}</span>
      <span class="m-team away"><span>${esc(m.away)}</span>${logo(m.awayLogo)}</span>
    </a>`;
}

function matchListHTML(title, list, code) {
  if (!list.length) return "";
  return `<h3 class="sub-title">${esc(title)}</h3>
    <div class="league-block">${list.map(function (m) { return leagueMatchRow(m, code); }).join("")}</div>`;
}

function byDate(a, b) { return String(a.date).localeCompare(String(b.date)); }

async function showLeaguesPage() {
  const tabs = $("league-tabs");
  const body = $("league-body");
  if (!tabs || !body) return;
  const index = await loadJSON("data/leagues.json");
  const list = index && index.leagues ? index.leagues : [];
  if (!list.length) {
    body.innerHTML = `<p class="empty">League tables are not available yet.</p>`;
    return;
  }
  async function pick(code) {
    history.replaceState(null, "", "#" + code);
    tabs.innerHTML = list.map(function (l) {
      return `<button class="tab${l.code === code ? " on" : ""}" data-code="${esc(l.code)}">${esc(l.name)}</button>`;
    }).join("");
    Array.from(tabs.querySelectorAll(".tab")).forEach(function (b) {
      b.onclick = function () { pick(b.dataset.code); };
    });
    body.innerHTML = `<p class="empty">Loading...</p>`;
    const data = await loadJSON("data/league-" + code + ".json");
    if (!data || !data.table) {
      body.innerHTML = `<p class="empty">This league is not available right now.</p>`;
      return;
    }
    const matches = data.matches || [];
    const results = matches.filter(isFinished).sort(byDate).reverse().slice(0, 8);
    const upcoming = matches.filter(isUpcoming).sort(byDate).slice(0, 8);
    body.innerHTML = `<h3 class="sub-title">Table</h3>
      <p class="page-intro">Click a team to see its matches and lineups.</p>
      ${tableHTML(data.table, null, code)}
      ${matchListHTML("Latest results", results, code)}
      ${matchListHTML("Upcoming matches", upcoming, code)}`;
  }
  const wanted = location.hash.slice(1);
  pick(list.some(function (l) { return l.code === wanted; }) ? wanted : list[0].code);
}

// ================= TEAM PAGE =================
function formStrip(games, teamId) {
  return games.map(function (m) {
    const mine = String(m.homeId) === String(teamId) ? m.hs : m.as;
    const theirs = String(m.homeId) === String(teamId) ? m.as : m.hs;
    const r = mine > theirs ? "W" : (mine < theirs ? "L" : "D");
    return `<span class="form-dot ${r}">${r}</span>`;
  }).join("");
}

async function showTeamPage() {
  const head = $("team-head");
  if (!head) return;
  const params = new URLSearchParams(location.search);
  const code = params.get("league");
  const teamId = params.get("team");
  const data = code ? await loadJSON("data/league-" + code + ".json") : null;
  const row = data && data.table ? data.table.find(function (r) { return String(r.teamId) === String(teamId); }) : null;
  if (!row) {
    head.innerHTML = `<p class="empty" style="width:100%">Team not found. <a href="leagues.html" style="color:var(--accent)">Back to leagues</a></p>`;
    return;
  }
  document.title = row.team + " | Kickoff Daily";
  const games = (data.matches || []).filter(function (m) {
    return String(m.homeId) === String(teamId) || String(m.awayId) === String(teamId);
  }).sort(byDate);
  const finished = games.filter(isFinished);
  const results = finished.slice().reverse();
  const upcoming = games.filter(isUpcoming);

  head.innerHTML = `
    ${logo(row.logo)}
    <div>
      <h2>${esc(row.team)}</h2>
      <div class="team-sub">${esc(data.name)} · #${esc(row.rank)} · ${esc(row.pts)} pts · ${esc(row.p)} played</div>
      <div class="form-strip">${formStrip(finished.slice(-5), teamId)}</div>
    </div>`;

  $("tab-matches").innerHTML =
    (matchListHTML("Upcoming matches", upcoming.slice(0, 6), code) || "") +
    (matchListHTML("Results", results.slice(0, 8), code) || "") ||
    `<p class="empty">No matches found for this team.</p>`;

  // Lineups of recent matches that have one
  const lineups = data.lineups || {};
  const withLineup = results.filter(function (m) { return lineups[m.id]; }).slice(0, 5);
  const lineupBox = $("tab-lineup");
  if (!withLineup.length) {
    lineupBox.innerHTML = `<p class="empty">No lineups saved for this team yet. Lineups appear here for matches where the data provider publishes them.</p>`;
  } else {
    let chosen = 0;
    function drawLineup() {
      const m = withLineup[chosen];
      const side = String(m.homeId) === String(teamId) ? "home" : "away";
      const opponent = side === "home" ? m.away : m.home;
      lineupBox.innerHTML = `
        <div class="tabs">${withLineup.map(function (g, i) {
          const opp = String(g.homeId) === String(teamId) ? g.away : g.home;
          return `<button class="tab${i === chosen ? " on" : ""}" data-i="${i}">vs ${esc(opp)}</button>`;
        }).join("")}</div>
        <div class="page-intro">${esc(row.team)} vs ${esc(opponent)} · ${esc(m.hs)} – ${esc(m.as)}</div>
        ${pitchHTML(lineups[m.id][side])}`;
      Array.from(lineupBox.querySelectorAll("[data-i]")).forEach(function (b) {
        b.onclick = function () { chosen = Number(b.dataset.i); drawLineup(); };
      });
    }
    drawLineup();
  }

  $("tab-table").innerHTML = tableHTML(data.table, [row.teamId], code);

  Array.from(document.querySelectorAll("[data-tab]")).forEach(function (btn) {
    btn.onclick = function () {
      Array.from(document.querySelectorAll("[data-tab]")).forEach(function (b) { b.classList.remove("on"); });
      Array.from(document.querySelectorAll(".tab-panel")).forEach(function (p) { p.hidden = true; });
      btn.classList.add("on");
      $("tab-" + btn.dataset.tab).hidden = false;
    };
  });
}

// ================= MATCH PAGE =================
function pitchHTML(side) {
  if (!side || !side.startXI || side.startXI.length < 11) {
    return `<p class="empty">Lineup not announced yet. Lineups usually appear about an hour before kick-off.</p>`;
  }
  const parts = (side.formation || "").split("-").map(Number).filter(function (n) { return n > 0; });
  const total = parts.reduce(function (a, b) { return a + b; }, 0);
  const rows = [[side.startXI[0]]];
  if (total === 10) {
    let i = 1;
    parts.forEach(function (n) { rows.push(side.startXI.slice(i, i + n)); i += n; });
  } else {
    rows.push(side.startXI.slice(1));
  }
  // Goalkeeper at the bottom, attackers at the top
  const pitchRows = rows.slice().reverse().map(function (row) {
    return `<div class="pitch-row">${row.map(function (p) {
      return `<div class="player">
        <div class="tip">${esc(p.name)} · ${esc(p.pos || "")}</div>
        <div class="dot-no">${esc(p.no)}</div>
        <div class="p-name">${esc(p.name)}</div>
      </div>`;
    }).join("")}</div>`;
  }).join("");

  const subs = (side.subs || []).map(function (p) {
    return `<span class="sub"><b>${esc(p.no)}</b>${esc(p.name)}</span>`;
  }).join("");

  return `<div class="formation">Formation: ${esc(side.formation || "-")}</div>
    <div class="pitch">${pitchRows}</div>
    ${subs ? `<h3 style="margin:22px 0 4px">Substitutes</h3><div class="subs">${subs}</div>` : ""}`;
}

async function showMatchPage(scores) {
  const head = $("match-head");
  if (!head) return;
  const params = new URLSearchParams(location.search);
  const code = params.get("league");
  const id = params.get("id");
  let m = null;
  let table = null;

  if (code) {
    const data = await loadJSON("data/league-" + code + ".json");
    const raw = data && data.matches ? data.matches.find(function (x) { return String(x.id) === String(id); }) : null;
    if (raw) {
      m = { id: raw.id, home: raw.home, away: raw.away, homeLogo: raw.homeLogo, awayLogo: raw.awayLogo,
            homeId: raw.homeId, awayId: raw.awayId, hs: raw.hs, as: raw.as, status: raw.status,
            minute: raw.minute, kickoff: raw.date, league: data.name, venue: raw.venue, referee: raw.referee,
            lineups: (data.lineups || {})[raw.id] || null };
      table = data.table;
    }
  } else {
    const list = scores && scores.matches ? scores.matches : [];
    m = list.find(function (x) { return String(x.id) === String(id); }) || null;
  }

  if (!m) {
    head.innerHTML = `<p class="empty" style="grid-column:1/-1">Match not found. <a href="scores.html" style="color:var(--accent)">Back to scores</a></p>`;
    return;
  }
  const st = statusInfo(m);
  function teamBox(name, logoUrl, teamId) {
    const label = code && teamId ? `<a href="team.html?league=${esc(code)}&team=${esc(teamId)}">${esc(name)}</a>` : esc(name);
    return `<div class="mh-team">${logo(logoUrl)}<span>${label}</span></div>`;
  }
  head.innerHTML = `
    ${teamBox(m.home, m.homeLogo, m.homeId)}
    <div><div class="mh-score">${scoreText(m)}</div><div class="mh-status${st.live ? " live" : ""}">${esc(st.text)}</div></div>
    ${teamBox(m.away, m.awayLogo, m.awayId)}`;
  $("match-comp").textContent = m.league || "";
  document.title = m.home + " vs " + m.away + " | Kickoff Daily";

  let side = "home";
  function drawLineups() {
    const lineups = m.lineups || {};
    $("tab-lineups").innerHTML = `
      <div class="team-toggle">
        <button class="tab${side === "home" ? " on" : ""}" data-side="home">${esc(m.home)}</button>
        <button class="tab${side === "away" ? " on" : ""}" data-side="away">${esc(m.away)}</button>
      </div>${pitchHTML(lineups[side])}`;
    Array.from($("tab-lineups").querySelectorAll("[data-side]")).forEach(function (b) {
      b.onclick = function () { side = b.dataset.side; drawLineups(); };
    });
  }
  drawLineups();

  $("tab-standings").innerHTML = table
    ? tableHTML(table, [m.homeId, m.awayId], code)
    : `<p class="empty">Open the <a href="leagues.html" style="color:var(--accent)">Leagues page</a> for full tables.</p>`;

  const kick = m.kickoff ? new Date(m.kickoff).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "-";
  $("tab-details").innerHTML = `
    <div class="info-row"><span>Kick-off</span><span>${esc(kick)}</span></div>
    <div class="info-row"><span>Competition</span><span>${esc(m.league || "-")}</span></div>
    <div class="info-row"><span>Venue</span><span>${esc(m.venue || "-")}</span></div>
    <div class="info-row"><span>Referee</span><span>${esc(m.referee || "-")}</span></div>`;

  Array.from(document.querySelectorAll("[data-tab]")).forEach(function (btn) {
    btn.onclick = function () {
      Array.from(document.querySelectorAll("[data-tab]")).forEach(function (b) { b.classList.remove("on"); });
      Array.from(document.querySelectorAll(".tab-panel")).forEach(function (p) { p.hidden = true; });
      btn.classList.add("on");
      $("tab-" + btn.dataset.tab).hidden = false;
    };
  });
}

// ================= START =================
async function init() {
  buildHeader();
  const page = document.body.dataset.page;
  const news = await loadJSON("data/news.json");
  const scores = await loadJSON("data/scores.json");

  if (page === "home") {
    const featured = (await loadJSON("data/featured.json")) || [];
    const latest = news && news.latest ? news.latest : [];
    const heroItems = featured.concat(latest.filter(function (i) { return i.image; })).slice(0, 5);
    buildHero(heroItems);
    const used = heroItems.map(function (i) { return i.link; });
    showNews(latest.filter(function (i) { return used.indexOf(i.link) === -1; }), "latest-news");

    const today = scores && scores.matches ? scores.matches.slice(0, 12) : [];
    if (today.length) {
      $("today-strip").innerHTML = today.map(miniCard).join("");
    } else if ($("today-section")) {
      $("today-section").remove();
    }
  }
  if (page === "international") showNews(news && news.international, "international-news");
  if (page === "club") showNews(news && news.club, "club-news");
  if (page === "leagues") showLeaguesPage();
  if (page === "team") showTeamPage();
  if (page === "scores") showScoresPage(scores);
  if (page === "match") showMatchPage(scores);

  buildFooter(news);
}

init();
