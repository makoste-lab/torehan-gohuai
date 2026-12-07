// トレハン ゴーファイ 公開版クライアント
"use strict";
let META = null;
let role = null;            // 'host' | 'player'
let code = null, hostToken = null, playerId = null, playerToken = null;
let state = null;
let selectedEnemy = null;
let selHand = null, selHand2 = null, selItem = null, selWall = null;
let pollTimer = null;
let lastPhaseTurn = "";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, body) {
  const opt = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "エラーが発生しました");
  return j;
}
function show(id) {
  for (const v of ["view-top", "view-host-setup", "view-host-room", "view-join", "view-char", "view-player-room"])
    $(v).classList.toggle("hidden", v !== id);
}
function goTop() { stopPoll(); show("view-top"); refreshResume(); }
function saveSession() {
  localStorage.setItem("tg-session", JSON.stringify({ role, code, hostToken, playerId, playerToken }));
}
function refreshResume() {
  const s = localStorage.getItem("tg-session");
  $("resume-btn").classList.toggle("hidden", !s);
  $("resume-note").textContent = s ? "前回のルームの続きがあります。" : "";
}
async function resume() {
  const s = JSON.parse(localStorage.getItem("tg-session") || "null");
  if (!s) return;
  role = s.role; code = s.code; hostToken = s.hostToken; playerId = s.playerId; playerToken = s.playerToken;
  try {
    const j = await api(`/api/rooms/${code}/state`);
    state = j.state;
    show(role === "host" ? "view-host-room" : "view-player-room");
    render(); startPoll();
  } catch { alert("前回のルームは見つかりませんでした"); localStorage.removeItem("tg-session"); refreshResume(); }
}

// ---------- ホスト ----------
function showHostSetup() {
  show("view-host-setup");
  const grid = $("enemy-grid"); grid.innerHTML = "";
  for (const e of META.enemies) {
    const b = document.createElement("button");
    b.className = "pick" + (selectedEnemy === e.id ? " selected" : "");
    b.innerHTML = `<img src="${esc(e.img)}" alt=""><span class="nm">${esc(e.name)}</span><span class="dt">${esc(e.note)}</span>`;
    b.onclick = () => { selectedEnemy = e.id; showHostSetup(); };
    grid.appendChild(b);
  }
  const sel = $("team-count"); sel.innerHTML = "";
  for (let i = 1; i <= 15; i++) {
    const o = document.createElement("option");
    o.value = i; o.textContent = i + "チーム" + (i === 9 ? "（基本マックス）" : "");
    if (i === 9) o.selected = true;
    sel.appendChild(o);
  }
  sel.onchange = updateHpPreview; updateHpPreview();
}
function updateHpPreview() {
  const n = parseInt($("team-count").value, 10);
  const table = { 4: 12, 5: 15, 6: 19, 7: 23, 8: 28, 9: 33, 10: 39, 11: 45 };
  let hpText;
  if (table[n]) hpText = `規定HP ${table[n]}`;
  else if (n < 4) hpText = `規定HP ${n * 3}（推定値）`;
  else { let hp = 45, inc = 7; for (let t = 12; t <= n; t++) { hp += inc; if ((t - 11) % 2 === 0) inc++; } hpText = `規定HP ${hp}（推定値）`; }
  const e = META.enemies.find(x => x.id === selectedEnemy);
  if (e) {
    if (e.hpType === "base") hpText += ` ＋ 修正${e.modifier} ＝ 敵HP ${parseInt(hpText.match(/\d+/)[0], 10) + e.modifier}`;
    if (e.hpType === "teams") hpText = `敵HP ＝ チーム数（${n}）`;
    if (e.hpType === "none") hpText = "HPなし（逃魂ルール）";
    if (e.hpType === "storm") hpText = "HPは開始前のじゃんけんで決まります";
  }
  $("hp-preview").textContent = hpText;
  const caps = { "せんし": 3, "プリンセス": 3, "ドワーフ": 2, "エスパー": 1, "にんじゃ": 1, "ぶどうか": 1, "まほうつかい": 1 };
  const order = ["せんし", "プリンセス", "ドワーフ", "ぶどうか", "にんじゃ", "せんし", "プリンセス", "まほうつかい", "エスパー"];
  let total = 12, i = 0;
  while (total < n) { caps[order[i % order.length]]++; total++; i++; }
  $("caps-preview").textContent = "キャラ枠：" + Object.entries(caps).map(([k, v]) => `${k} ${v}`).join("／");
}
async function createRoom() {
  if (!selectedEnemy) { alert("敵を選んでください"); return; }
  try {
    const j = await api("/api/rooms", { enemyId: selectedEnemy, teamCount: parseInt($("team-count").value, 10) });
    role = "host"; code = j.code; hostToken = j.hostToken; state = j.state;
    saveSession(); show("view-host-room"); render(); startPoll();
  } catch (e) { alert(e.message); }
}
async function hostStart() { try { state = (await api(`/api/rooms/${code}/start`, { hostToken })).state; render(); } catch (e) { alert(e.message); } }
async function hostClose() { try { state = (await api(`/api/rooms/${code}/close`, { hostToken })).state; render(); } catch (e) { alert(e.message); } }
async function hostNext() { try { state = (await api(`/api/rooms/${code}/next`, { hostToken })).state; render(); } catch (e) { alert(e.message); } }
async function hostEnd() {
  if (!confirm("ルームを終了しますか？")) return;
  try { await api(`/api/rooms/${code}/end`, { hostToken }); } catch {}
  localStorage.removeItem("tg-session"); goTop();
}

// ---------- プレイヤー ----------
function showJoin() { show("view-join"); $("join-error").textContent = ""; }
let joinCheckedState = null;
async function checkRoom() {
  code = $("join-code").value.trim();
  try {
    const j = await api(`/api/rooms/${code}/state`);
    joinCheckedState = j.state; state = j.state;
    showCharSelect(); startPoll();
  } catch (e) { $("join-error").textContent = e.message; }
}
function showCharSelect() {
  show("view-char");
  const grid = $("char-grid"); grid.innerHTML = "";
  const counts = state.charCounts || {};
  for (const a of META.allies) {
    const cap = state.caps[a.name] || 0, used = counts[a.name] || 0, left = cap - used;
    const b = document.createElement("button");
    b.className = "pick"; b.disabled = left <= 0;
    b.innerHTML = `<img src="${esc(a.img)}" alt=""><span class="nm">${esc(a.name)}（ハート${a.hp}）</span>
      <span class="dt">かち 敵に${a.win.damage}${a.draw.target === "enemy" ? `／あいこ 敵に${a.draw.damage}` : `／あいこ 自分${a.draw.damage}`}${a.lose.target === "self" ? `／まけ 自分${a.lose.damage}` : ""}</span>
      <span class="dt">${a.boosters ? `ブースター×${a.boosters} ` : ""}${a.potions ? `ポーション×${a.potions} ` : ""}${a.walls ? `壁×${a.walls}` : ""}</span>
      <span class="dt">${left > 0 ? `あと ${left} 枠` : "満員"}</span>`;
    b.onclick = () => joinRoom(a.id);
    grid.appendChild(b);
  }
}
async function joinRoom(charId) {
  const name = $("join-name").value.trim();
  if (!name) { $("char-error").textContent = "なまえを入れてください"; return; }
  try {
    const j = await api(`/api/rooms/${code}/join`, { name, charId });
    role = "player"; playerId = j.playerId; playerToken = j.token; state = j.state;
    saveSession(); show("view-player-room"); render();
  } catch (e) { $("char-error").textContent = e.message; }
}

// ---------- 送信 ----------
function handButtonsHtml(container, current, fn) {
  container.innerHTML = "";
  for (const h of ["グー", "チョキ", "パー"]) {
    const b = document.createElement("button");
    b.className = "hand" + (current === h ? " selected" : "");
    b.textContent = h;
    b.onclick = () => fn(h);
    container.appendChild(b);
  }
}
async function submitTurn() {
  if (!selHand) { alert("手を選んでください"); return; }
  if (selItem === "booster" && !selHand2) { alert("ブースターの2回目の手を選んでください"); return; }
  try {
    const body = { playerId, token: playerToken, hand: selHand, item: selItem, hand2: selHand2, wallTargetId: selWall };
    state = (await api(`/api/rooms/${code}/submit`, body)).state;
    selHand = selHand2 = selItem = selWall = null;
    render();
  } catch (e) { alert(e.message); }
}
async function submitOpening() {
  if (!selHand) { alert("手を選んでください"); return; }
  try {
    state = (await api(`/api/rooms/${code}/opening-submit`, { playerId, token: playerToken, hand: selHand })).state;
    selHand = null; render();
  } catch (e) { alert(e.message); }
}

// ---------- 描画 ----------
function enemyHtml() {
  const e = state.enemy;
  let hpHtml = "";
  if (state.enemyHP != null) {
    const pct = state.enemyMaxHP ? Math.max(0, state.enemyHP / state.enemyMaxHP * 100) : 0;
    hpHtml = `<div class="hpbar"><div style="width:${pct}%"></div><span>ハート ${state.enemyHP} / ${state.enemyMaxHP}${state.hpEstimated ? "（規定HPは推定値）" : ""}</span></div>`;
  } else if (e.special === "nigedama") {
    hpHtml = `<p class="myhp">ターン${state.turn}：あと負けてもいいチーム数 ${state.nigedamaAllowance}（全チーム負けなしで勝利）</p>`;
  }
  let extra = "";
  if (state.stormBodies) extra = `<p class="note">ストームトルーパー ${state.stormBodies}体（1体 ${state.stormBodyHP} ハート）</p>`;
  if (state.openingBonus) extra += `<p class="note">ミニオンズ開始ボーナス +${state.openingBonus}</p>`;
  if (state.possessedId) {
    const t = state.players.find(p => p.id === state.possessedId);
    if (t) extra += `<p class="note">花子さんの憑依先：${esc(t.name)}</p>`;
  }
  if (state.pakkunTargetId) {
    const t = state.players.find(p => p.id === state.pakkunTargetId);
    if (t) extra += `<p class="note">パックンフラワーの指定チーム：${esc(t.name)}</p>`;
  }
  return `<div class="enemy-hero"><h2>${esc(e.name)}</h2><img src="${esc(e.img)}" alt=""><p class="note">${esc(e.note)}</p>${hpHtml}${extra}</div>`;
}
function playersTableHtml() {
  let rows = state.players.map(p => `<tr class="${p.alive ? "" : "dead"}"><td>${esc(p.name)}</td><td>${esc(p.charName)}</td><td>❤ ${p.hp}/${p.maxHP}</td><td>${p.alive ? (p.resting ? "やすみ中" : (p.submitted ? "送信ずみ ✅" : "考え中…")) : "たおれた"}</td><td>${p.boosters ? `ブースター${p.boosters} ` : ""}${p.potions ? `ポーション${p.potions} ` : ""}${p.walls ? `壁${p.walls}` : ""}</td></tr>`).join("");
  if (!rows) rows = `<tr><td colspan="5">まだ誰も参加していません</td></tr>`;
  return `<table class="players"><tr><th>なまえ</th><th>キャラ</th><th>ハート</th><th>状態</th><th>アイテム</th></tr>${rows}</table>`;
}
function resultHtml() {
  const r = state.lastResult;
  if (!r) return "";
  if (r.opening) return `<div class="result-entry">${esc(r.text)}</div>`;
  let h = "";
  if (r.victory) h += `<div class="banner win">🎉 勝利！</div>`;
  if (r.defeat) h += `<div class="banner lose">全員たおれてしまった…</div>`;
  h += `<p class="myhp">ターン${r.turn} 結果：敵の手は <b>${esc(r.enemyHand)}</b>${r.entries.some(e => e.hand2) ? `（ブースター2回目：${esc(r.enemyHand2)}）` : ""}／敵へのダメージ合計 ${r.totalEnemyDmg}</p>`;
  if (r.waveFired) h += `<div class="banner">🌊 ゲンシカイオーガの「こんげんのはどう」が発動！</div>`;
  for (const e of r.entries) {
    const oc = e.outcome === "win" ? "かち！" : e.outcome === "draw" ? "あいこ" : e.outcome === "lose" ? "まけ" : "―";
    h += `<div class="result-entry"><b>${esc(e.name)}</b>（${esc(e.charName)}）${e.hand ? ` ${esc(e.hand)}${e.hand2 ? "+" + esc(e.hand2) : ""} → ${oc}` : ""}${e.item ? `［${e.item === "potion" ? "ポーション" : "ブースター"}］` : ""}${e.enemyDmg ? ` 敵に${e.enemyDmg}` : ""}${e.selfDmg ? ` 自分に${e.selfDmg}` : ""}${e.waveDmg ? `（うち波動 +${e.waveDmg}）` : ""}${e.heal ? ` 回復${e.heal}` : ""}${e.note ? `<br><span class="note">${esc(e.note)}</span>` : ""}</div>`;
  }
  return h;
}
function logHtml() { return state.log.map(l => `<div>${esc(l)}</div>`).join(""); }

function render() {
  if (!state) return;
  const key = state.phase + ":" + state.turn + ":" + state.players.length;
  if (role === "host") {
    $("host-code").textContent = state.code;
    $("host-main").innerHTML = enemyHtml() + playersTableHtml() + (state.phase === "result" || state.phase === "finished" ? resultHtml() : "");
    $("host-start").classList.toggle("hidden", state.phase !== "lobby");
    $("host-close").classList.toggle("hidden", state.phase !== "battle");
    $("host-next").classList.toggle("hidden", state.phase !== "result");
    $("host-log").innerHTML = logHtml();
    $("host-log").scrollTop = 1e6;
  } else if (role === "player") {
    // キャラ選択中に枠が更新されたら再描画
    if (!$("view-char").classList.contains("hidden")) { showCharSelect(); return; }
    const me = state.players.find(p => p.id === playerId);
    let h = enemyHtml();
    if (me) h += `<p class="myhp">${esc(me.name)}（${esc(me.charName)}）❤ ${me.hp}/${me.maxHP}${me.alive ? "" : " たおれた"}</p>`;
    h += playersTableHtml();
    if (state.phase === "result" || state.phase === "finished") h += resultHtml();
    $("player-main").innerHTML = h;
    $("player-log").innerHTML = logHtml();
    renderPlayerAction(me);
  }
  lastPhaseTurn = key;
}
function renderPlayerAction(me) {
  const box = $("player-action");
  if (!me) { box.innerHTML = "<p>参加情報が見つかりません</p>"; return; }
  if (state.phase === "lobby") { box.innerHTML = "<p class='myhp'>ホストがバトルを開始するのを待ってね</p>"; return; }
  if (state.phase === "finished") { box.innerHTML = ""; return; }
  if (state.phase === "opening") {
    if (state.representativeId === me.id) {
      box.innerHTML = `<p class="myhp">あなたが代表です！開始前のじゃんけんの手を選んでね</p><div class="hands" id="op-hands"></div><button class="big wide" onclick="submitOpening()">送信</button>`;
      handButtonsHtml($("op-hands"), selHand, v => { selHand = v; renderPlayerAction(me); });
    } else {
      const rep = state.players.find(p => p.id === state.representativeId);
      box.innerHTML = `<p class="myhp">代表（${esc(rep ? rep.name : "")}）の開始前じゃんけんを待ってね</p>`;
    }
    return;
  }
  if (state.phase === "result") { box.innerHTML = "<p class='myhp'>次のターンを待ってね</p>"; return; }
  // battle
  if (!me.alive) { box.innerHTML = "<p class='myhp'>たおれてしまった…みんなを応援してね</p>"; return; }
  if (me.resting) { box.innerHTML = "<p class='myhp'>この回は1回やすみです</p>"; return; }
  if (me.submitted) { box.innerHTML = "<p class='myhp'>送信ずみ！みんながそろうのを待ってね</p>"; return; }
  const noItems = state.enemy.special === "noItems" || state.enemy.special === "alpaca";
  const noBooster = noItems || state.enemy.special === "noBooster" || state.enemy.special === "kaiooga";
  let items = "";
  if (!noItems && me.potions > 0) items += `<button class="item-btn ${selItem === "potion" ? "selected" : ""}" onclick="pickItem('potion')">ポーション（残り${me.potions}）</button>`;
  if (!noBooster && me.boosters > 0) items += `<button class="item-btn ${selItem === "booster" ? "selected" : ""}" onclick="pickItem('booster')">ブースター（残り${me.boosters}）</button>`;
  if (selItem) items += `<button class="item-btn" onclick="pickItem(null)">アイテムなしに戻す</button>`;
  let wall = "";
  if (me.charId === "dwarf" && me.walls > 0 && !noItems) {
    const others = state.players.filter(p => p.id !== me.id && p.alive);
    wall = `<label class="fld">壁（残り${me.walls}）：守る味方
      <select class="wallsel" id="wall-sel" onchange="selWall=this.value||null"><option value="">使わない</option>${others.map(p => `<option value="${p.id}" ${selWall === p.id ? "selected" : ""}>${esc(p.name)}（${esc(p.charName)}）</option>`).join("")}</select></label>`;
  }
  box.innerHTML = `
    <p class="myhp">ターン${state.turn}：手を選んでね</p>
    <div class="hands" id="h1"></div>
    ${selItem === "booster" ? `<p class="myhp">ブースター2回目の手</p><div class="hands" id="h2"></div>` : ""}
    <div class="itemrow">${items}</div>
    ${wall}
    <button class="big wide" onclick="submitTurn()">送信！</button>`;
  handButtonsHtml($("h1"), selHand, v => { selHand = v; renderPlayerAction(me); });
  if (selItem === "booster") handButtonsHtml($("h2"), selHand2, v => { selHand2 = v; renderPlayerAction(me); });
}
function pickItem(v) {
  selItem = v; if (v !== "booster") selHand2 = null;
  const me = state.players.find(p => p.id === playerId);
  renderPlayerAction(me);
}

// ---------- ポーリング ----------
function startPoll() {
  stopPoll();
  pollTimer = setInterval(async () => {
    if (!code) return;
    try {
      const j = await api(`/api/rooms/${code}/state`);
      state = j.state; render();
    } catch { /* ルーム終了時などは無視 */ }
  }, 1500);
}
function stopPoll() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

(async () => {
  META = await api("/api/meta");
  refreshResume();
})();
