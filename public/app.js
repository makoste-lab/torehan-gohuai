// トレハン ゴーファイ 公開版クライアント
"use strict";
let META = null;
let role = null;            // 'host' | 'player'
let code = null, hostToken = null, playerId = null, playerToken = null;
let state = null;
let selectedEnemy = null;
let stageSelections = [];   // ステージ制のセットリスト（敵idの配列）
let selHand = null, selHand2 = null, selItem = null, selWall = null, selPotionTarget = null;
let pollTimer = null;
let lastPhaseTurn = "";

// ---------- 結果発表の演出（敵の手ポップ＋HPゲージ） ----------
const HAND_IMG = { "グー": "/img/hands/rock.webp", "チョキ": "/img/hands/scissors.webp", "パー": "/img/hands/paper.webp" };
let lastRevealKey = "";        // 手ポップを出した結果のキー（同じ結果で二重に出さない）
let revealTimer1 = null, revealTimer2 = null, shakeTimer = null;
let hpShownKey = null, hpShownHp = null;  // 画面に表示済みの敵HP（ゲージのアニメ開始点）
let hpAnimToPct = null;        // ゲージをアニメーションさせる先の幅（%）。nullならアニメなし
let hpPopDelay = 0;            // 手ポップに続けてゲージを動かすための遅延（ms）

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, body) {
  const opt = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {};
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "エラーが発生しました");
  return j;
}
// 状態取得パス：ホストのときだけ hostToken を付け、ホスト向け状態（花子さんのとりつき先など）を受け取る
function statePath() {
  return `/api/rooms/${code}/state` + (role === "host" && hostToken ? `?hostToken=${encodeURIComponent(hostToken)}` : "");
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
    const j = await api(statePath());
    state = j.state;
    show(role === "host" ? "view-host-room" : "view-player-room");
    render(); startPoll();
  } catch { alert("前回のルームは見つかりませんでした"); localStorage.removeItem("tg-session"); refreshResume(); }
}

// ---------- ホスト ----------
function stageCountSel() { return parseInt(($("stage-count") || {}).value || "1", 10); }
function firstStageEnemyId() {
  if (stageCountSel() > 1) return stageSelections[0] || null;
  return selectedEnemy;
}
function renderStageSelectors() {
  const n = stageCountSel();
  const grid = $("enemy-grid"), box = $("stage-selects");
  if (n <= 1) { grid.classList.remove("hidden"); box.classList.add("hidden"); box.innerHTML = ""; return; }
  grid.classList.add("hidden"); box.classList.remove("hidden");
  while (stageSelections.length < n) stageSelections.push(selectedEnemy || META.enemies[0].id);
  stageSelections = stageSelections.slice(0, n);
  box.innerHTML = "";
  for (let i = 0; i < n; i++) {
    const lab = document.createElement("label");
    lab.className = "fld";
    lab.innerHTML = `第${i + 1}ステージの敵`;
    const row = document.createElement("div");
    row.className = "stage-row";
    const thumb = document.createElement("img");
    thumb.className = "stage-thumb";
    thumb.alt = "";
    const cur = META.enemies.find(e => e.id === stageSelections[i]);
    if (cur) thumb.src = cur.img;
    const trait = document.createElement("div");
    trait.className = "stage-trait";
    trait.textContent = cur ? `特徴：${cur.trait || ""}` : "";
    const s = document.createElement("select");
    for (const e of META.enemies) {
      const o = document.createElement("option");
      o.value = e.id; o.textContent = e.name;
      if (stageSelections[i] === e.id) o.selected = true;
      s.appendChild(o);
    }
    s.onchange = () => {
      stageSelections[i] = s.value;
      const en = META.enemies.find(e => e.id === s.value);
      if (en) { thumb.src = en.img; trait.textContent = `特徴：${en.trait || ""}`; }
      updateHpPreview();
    };
    row.appendChild(thumb);
    row.appendChild(s);
    lab.appendChild(row);
    lab.appendChild(trait);
    box.appendChild(lab);
  }
}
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
  const sc = $("stage-count");
  sc.onchange = () => { renderStageSelectors(); updateHpPreview(); };
  renderStageSelectors();
  const sel = $("team-count"); sel.innerHTML = "";
  for (let i = 1; i <= 20; i++) {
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
  let base, estimated = false;
  if (table[n]) base = table[n];
  else if (n < 4) { base = n * 3; estimated = true; }
  else { base = 45 + (n - 11) * 5; estimated = true; }
  let hpText = `規定HP ${base}${estimated ? "（推定値）" : ""}`;
  const sc = stageCountSel();
  const mult = { 1: 1.0, 2: 0.9, 3: 0.8, 4: 0.7 }[sc] || 1.0;
  const e = META.enemies.find(x => x.id === firstStageEnemyId());
  if (e) {
    if (e.hpType === "base") {
      const raw = base + e.modifier;
      if (sc > 1) hpText += ` ＋ 修正${e.modifier} ＝ ${raw} → ${sc}ステージ補正 ×${mult} ＝ 敵HP ${Math.max(1, Math.round(raw * mult))}`;
      else hpText += ` ＋ 修正${e.modifier} ＝ 敵HP ${raw}`;
    }
    if (e.hpType === "teams") hpText = `敵HP ＝ チーム数（${n}）`;
    if (e.hpType === "none") hpText = "HPなし（逃魂ルール）";
    if (e.hpType === "storm") hpText = "HPは開始前のじゃんけんで決まります";
  }
  if (sc > 1) hpText += `（第1ステージの目安。各ステージの敵HPは、そのステージ開始時点の参加人数で決まります）`;
  $("hp-preview").textContent = hpText;
  const caps = { "せんし": 3, "プリンセス": 3, "ドワーフ": 2, "エスパー": 1, "にんじゃ": 1, "ぶどうか": 1, "まほうつかい": 1 };
  const order = ["せんし", "プリンセス", "ドワーフ", "ぶどうか", "にんじゃ", "せんし", "プリンセス", "まほうつかい", "エスパー"];
  let total = 12, i = 0;
  while (total < n) { caps[order[i % order.length]]++; total++; i++; }
  $("caps-preview").textContent = "キャラ枠：" + Object.entries(caps).map(([k, v]) => `${k} ${v}`).join("／");
}
async function createRoom() {
  const n = stageCountSel();
  let enemyIds;
  if (n > 1) {
    if (stageSelections.length !== n || stageSelections.some(x => !x)) { alert("各ステージの敵を選んでください"); return; }
    enemyIds = stageSelections.slice();
  } else {
    if (!selectedEnemy) { alert("敵を選んでください"); return; }
    enemyIds = [selectedEnemy];
  }
  try {
    const j = await api("/api/rooms", { enemyIds, teamCount: parseInt($("team-count").value, 10) });
    role = "host"; code = j.code; hostToken = j.hostToken; state = j.state;
    saveSession(); show("view-host-room"); render(); startPoll();
  } catch (e) { alert(e.message); }
}
async function hostNextStage() { try { state = (await api(`/api/rooms/${code}/next-stage`, { hostToken })).state; render(); } catch (e) { alert(e.message); } }
async function drawGacha() { try { state = (await api(`/api/rooms/${code}/gacha`, { playerId, token: playerToken })).state; render(); } catch (e) { alert(e.message); } }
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
// サーバー側 baseHP と同じ規定HP計算（途中参戦時のスケーリング予測表示用）
function clientBaseHP(n) {
  const table = { 4: 12, 5: 15, 6: 19, 7: 23, 8: 28, 9: 33, 10: 39, 11: 45 };
  if (table[n] != null) return table[n];
  if (n < 4) return n * 3;
  // 12チーム以降は伸びを緩やかにし、1チームごとに+5で固定
  return 45 + (n - 11) * 5;
}
function showCharSelect() {
  show("view-char");
  const late = state.phase !== "lobby";
  const overCap = late && state.players.length >= state.teamCount;
  const atMax = late && state.players.length >= (state.maxTeams || 20);
  const lateNote = $("char-late");
  if (lateNote) lateNote.textContent = !late ? "" : atMax
    ? "バトルは始まっていますが、参加人数が上限（20チーム）に達しているため、これ以上参戦できません。"
    : overCap
      ? `バトルはもう始まっています。設定チーム数（${state.teamCount}チーム）を超えての途中参戦です。参戦すると味方が増える分、敵のハートも上がります（ハートは敵の残り具合に応じて、減った状態でスタートします）。`
      : "バトルはもう始まっています。途中参戦できます（ハートは敵の残り具合に応じて、減った状態でスタートします）。";
  const grid = $("char-grid"); grid.innerHTML = "";
  const counts = state.charCounts || {};
  for (const a of META.allies) {
    const cap = state.caps[a.name] || 0, used = counts[a.name] || 0, left = cap - used;
    let startNote = "";
    if (late && state.enemyHP != null && state.enemyMaxHP) {
      // 設定超過の参戦では、敵HPが上がったあとの割合でスタートHPが決まる
      let hp = state.enemyHP, max = state.enemyMaxHP;
      if (overCap && state.enemy.hpType === "base") {
        const eff = Math.max(state.scaledTeams || state.teamCount, state.teamCount);
        const d = clientBaseHP(eff + 1) - clientBaseHP(eff);
        hp += d; max += d;
      }
      const sh = Math.max(1, Math.ceil(a.hp * (hp / max)));
      startNote = `<span class="dt">途中参戦：ハート${sh}でスタート</span>`;
    }
    const b = document.createElement("button");
    b.className = "pick"; b.disabled = left <= 0 || atMax;
    b.innerHTML = `<img src="${esc(a.img)}" alt=""><span class="nm">${esc(a.name)}（ハート${a.hp}）</span>
      <span class="dt">かち 敵に${a.win.damage}${a.draw.target === "enemy" ? `／あいこ 敵に${a.draw.damage}` : `／あいこ 自分${a.draw.damage}`}${a.lose.target === "self" ? `／まけ 自分${a.lose.damage}` : ""}</span>
      <span class="dt">${a.boosters ? `ブースター×${a.boosters} ` : ""}${a.potions ? `ポーション×${a.potions} ` : ""}${a.walls ? `壁×${a.walls}` : ""}</span>
      ${startNote}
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
    const body = { playerId, token: playerToken, hand: selHand, item: selItem, hand2: selHand2, wallTargetId: selWall,
      potionTargetId: selItem === "potion" ? (selPotionTarget || playerId) : null };
    state = (await api(`/api/rooms/${code}/submit`, body)).state;
    // 選択は保持する（ホストが締め切るまで変更して送信し直せる）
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
    // ゲージ演出：前回表示したHPから現在HPへスーッと動かす。開始点は表示済みHPを覚えておいて使う
    const hpKey = state.code + ":" + (state.stageIndex || 0);
    let fromHp = state.enemyHP;
    if (hpShownKey === hpKey && hpShownHp != null) fromHp = hpShownHp;
    hpShownKey = hpKey; hpShownHp = state.enemyHP;
    const max = state.enemyMaxHP || 0;
    const pctOf = v => max ? Math.min(100, Math.max(0, v / max * 100)) : 0;
    const fromPct = pctOf(fromHp), toPct = pctOf(state.enemyHP);
    hpAnimToPct = fromPct !== toPct ? toPct : null;
    const diff = state.enemyHP - fromHp;
    const pop = diff !== 0 ? `<span class="hp-pop ${diff < 0 ? "dmg" : "heal"}" style="animation-delay:${hpPopDelay}ms">${diff < 0 ? diff : "+" + diff}</span>` : "";
    hpHtml = `<div class="hpbar-wrap"><div class="hpbar"><div class="hpfill" style="width:${fromPct}%"></div><span>ハート ${state.enemyHP} / ${state.enemyMaxHP}${state.hpEstimated ? "（規定HPは推定値）" : ""}</span></div>${pop}</div>`;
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
  let verdict = "";
  if (state.phase === "finished") {
    verdict = state.winner === "players"
      ? `<div class="verdict victory">Victory!!</div>`
      : `<div class="verdict lose">Lose...</div>`;
  }
  let stageHtml = "";
  if (state.stageCount > 1 && state.stageList) {
    // セットリスト一覧：全ステージの敵（サムネイル・名前・特徴）を事前に確認でき、現在のステージも分かる
    const rows = state.stageList.map((s, i) => {
      const cls = i === state.stageIndex ? "now" : i < state.stageIndex ? "done" : "";
      const mark = i === state.stageIndex ? "（▶ たたかっているところ）" : i < state.stageIndex ? "（✓ クリア）" : "";
      return `<div class="stage-info ${cls}"><img class="stage-thumb" src="${esc(s.img)}" alt=""><div class="stage-info-body"><b>第${i + 1}ステージ：${esc(s.name)}</b>${mark}<br><span class="stage-trait-text">${esc(s.trait || "")}</span></div></div>`;
    }).join("");
    stageHtml = `<p class="stage-banner">第${state.stageIndex + 1}ステージ ／ 全${state.stageCount}ステージ</p><div class="stage-infos">${rows}</div>`;
  }
  return `<div class="enemy-hero">${stageHtml}<h2>${esc(e.name)}</h2><div class="enemy-img-wrap"><img src="${esc(e.img)}" alt="">${verdict}</div><p class="note">${esc(e.note)}</p>${hpHtml}${extra}</div>`;
}
function gachaResultText(r) { return `🎁 ${esc(r.label)}${r.noEffect ? "（満タンで効果なし）" : r.amount ? `（${r.amount}回復）` : ""}${r.revived ? "・復活！" : ""}`; }
function gachaHtml() {
  if (state.phase !== "gacha" || !state.gacha) return "";
  const draws = state.gacha.drawsPerPlayer || 1;
  const rows = state.players.map(p => {
    const arr = state.gacha.results[p.id] || [];
    const left = draws - arr.length;
    const txt = arr.length
      ? arr.map(gachaResultText).join(" ／ ") + (left > 0 ? `（あと${left}回引けます）` : "")
      : "まだ引いていません";
    return `<div class="result-entry"><b>${esc(p.name)}</b>（${esc(p.charName)}）：${txt}</div>`;
  }).join("");
  return `<div class="banner win">🎉 第${state.stageIndex + 1}ステージ クリア！</div><p class="myhp">ガチャ結果（${state.gacha.drawnCount}/${state.gacha.totalCount}人 完了${draws > 1 ? `・1人${draws}回まで` : ""}）</p>${rows}`;
}
function playersTableHtml() {
  let rows = state.players.map(p => `<tr class="${p.alive ? "" : "dead"}"><td>${esc(p.name)}${p.lateJoin ? ' <span class="late">途中参戦</span>' : ""}</td><td>${esc(p.charName)}</td><td>❤ ${p.hp}/${p.maxHP}</td><td>${p.alive ? (p.resting ? "やすみ中" : (p.submitted ? "送信ずみ ✅" : "考え中…")) : "たおれた"}</td><td>${p.boosters ? `ブースター${p.boosters} ` : ""}${p.potions ? `ポーション${p.potions} ` : ""}${p.walls ? `壁${p.walls}` : ""}</td></tr>`).join("");
  if (!rows) rows = `<tr><td colspan="5">まだ誰も参加していません</td></tr>`;
  return `<table class="players"><tr><th>なまえ</th><th>キャラ</th><th>ハート</th><th>状態</th><th>アイテム</th></tr>${rows}</table>`;
}
function resultHtml() {
  const r = state.lastResult;
  if (!r) return "";
  if (r.opening) return `<div class="result-entry">${esc(r.text)}</div>`;
  let h = "";
  if (r.stageClear) h += `<div class="banner win">🎉 ステージクリア！</div>`;
  else if (r.victory) h += `<div class="banner win">🎉 勝利！</div>`;
  if (r.defeat) h += `<div class="banner lose">全員たおれてしまった…</div>`;
  h += `<p class="myhp">ターン${r.turn} 結果：敵の手は <b>${esc(r.enemyHand)}</b>${r.entries.some(e => e.hand2) ? `（ブースター2回目：${esc(r.enemyHand2)}）` : ""}／敵へのダメージ合計 ${r.totalEnemyDmg}</p>`;
  if (r.waveFired) h += `<div class="banner">🌊 ゲンシカイオーガの「こんげんのはどう」が発動！このターンは敵にダメージが入らない！味方の被ダメージは波動分のみ！</div>`;
  if (r.beamFired) h += `<div class="banner">💥 ミュウツーの「はかいこうせん」が発動！</div>`;
  if (r.heavyFired) h += `<div class="banner">🐻 ヘビー・ベビー・ベアー：このターンは味方へのダメージ2倍！</div>`;
  for (const e of r.entries) {
    const oc = e.outcome === "win" ? "かち！" : e.outcome === "draw" ? "あいこ" : e.outcome === "lose" ? "まけ" : "―";
    h += `<div class="result-entry"><b>${esc(e.name)}</b>（${esc(e.charName)}）${e.hand ? ` ${esc(e.hand)}${e.hand2 ? "+" + esc(e.hand2) : ""} → ${oc}` : ""}${e.item ? `［${e.item === "potion" ? "ポーション" : "ブースター"}］` : ""}${e.enemyDmg ? ` 敵に${e.enemyDmg}` : ""}${e.enemyDmgBlocked ? ` 敵に${e.enemyDmgBlocked}→無効（こんげんのはどう）` : ""}${e.selfDmg ? ` 自分に${e.selfDmg}${e.doubled ? "（2倍適用）" : ""}` : ""}${e.waveDmg ? `（波動分のみ）` : ""}${e.beamDmg ? `（うち破壊光線 +${e.beamDmg}）` : ""}${e.heal ? ` ${esc(e.healTargetName || e.name)}を${e.healApplied != null ? e.healApplied : e.heal}回復` : ""}${e.note ? `<br><span class="note">${esc(e.note)}</span>` : ""}</div>`;
  }
  return h;
}
function logHtml() { return state.log.map(l => `<div>${esc(l)}</div>`).join(""); }

function render() {
  if (!state) return;
  const key = state.phase + ":" + (state.stageIndex || 0) + ":" + state.turn + ":" + state.players.length;
  // フェーズ／ターンが変わったら入力選択をリセット
  if (key !== lastPhaseTurn) { selHand = selHand2 = selItem = selWall = selPotionTarget = null; }
  // 結果発表の演出：新しいターン結果が来たら、敵の手ポップを1回だけ出す（ゲージは少し遅れて動かす）
  let reveal = null;
  const r0 = state.lastResult;
  if (r0 && !r0.opening && r0.enemyHand && (state.phase === "result" || state.phase === "finished" || state.phase === "gacha")) {
    const rk = state.code + ":" + (state.stageIndex || 0) + ":" + r0.turn;
    if (rk !== lastRevealKey) { lastRevealKey = rk; reveal = r0; }
  }
  hpPopDelay = reveal ? 550 : 0;
  if (role === "host") {
    $("host-code").textContent = state.code;
    $("host-main").innerHTML = enemyHtml() + playersTableHtml() + (state.phase === "result" || state.phase === "finished" ? resultHtml() : "") + gachaHtml();
    $("host-start").classList.toggle("hidden", state.phase !== "lobby");
    $("host-close").classList.toggle("hidden", state.phase !== "battle");
    $("host-next").classList.toggle("hidden", state.phase !== "result");
    $("host-next-stage").classList.toggle("hidden", state.phase !== "gacha");
    if (state.phase === "gacha" && state.gacha && state.gacha.pendingNames.length)
      $("host-next-stage").textContent = `次のステージへ（未実施：${state.gacha.pendingNames.join("、")}）`;
    else $("host-next-stage").textContent = "次のステージへ";
    $("host-log").innerHTML = logHtml();
    $("host-log").scrollTop = 1e6;
  } else if (role === "player") {
    // キャラ選択中に枠が更新されたら再描画
    if (!$("view-char").classList.contains("hidden")) { showCharSelect(); return; }
    const me = state.players.find(p => p.id === playerId);
    let h = enemyHtml();
    if (me) h += `<p class="myhp">${esc(me.name)}（${esc(me.charName)}）❤ ${me.hp}/${me.maxHP}${me.lateJoin ? ' <span class="late">途中参戦</span>' : ""}${me.alive ? "" : " たおれた"}</p>`;
    h += playersTableHtml();
    if (state.phase === "result" || state.phase === "finished") h += resultHtml();
    if (state.phase === "gacha") h += gachaHtml();
    $("player-main").innerHTML = h;
    $("player-log").innerHTML = logHtml();
    renderPlayerAction(me);
  }
  if (reveal) playHandReveal(reveal.enemyHand, reveal.enemyHand2);
  playHpAnim();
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
  if (state.phase === "gacha") {
    const draws = (state.gacha && state.gacha.drawsPerPlayer) || 1;
    const arr = (state.gacha && state.gacha.results[me.id]) || [];
    const left = draws - arr.length;
    const drawnHtml = arr.length ? `<p class="myhp">あなたのガチャ結果：${arr.map(gachaResultText).join(" ／ ")}</p>` : "";
    if (left <= 0) {
      box.innerHTML = `${drawnHtml}<p class='myhp'>ホストが次のステージを始めるのを待ってね</p>`;
    } else {
      box.innerHTML = `${drawnHtml}<p class="myhp">ステージクリア！🎁 ガチャをあと${left}回引けます${me.alive ? "" : "（たおれていても引けます。回復かアイテムで復活！）"}</p><button class="big wide" onclick="drawGacha()">🎁 ガチャを引く！（あと${left}回）</button>`;
    }
    return;
  }
  // 想定外のフェーズではバトル入力を出さず、切り替え中であることを示す（古い画面のまま固まるのを防ぐ）
  if (state.phase !== "battle") { box.innerHTML = "<p class='myhp'>画面の切り替え中です…切り替わらない場合はページを再読み込みしてください</p>"; return; }
  // battle
  if (!me.alive) { box.innerHTML = "<p class='myhp'>たおれてしまった…みんなを応援してね</p>"; return; }
  if (me.resting) { box.innerHTML = "<p class='myhp'>この回は1回やすみです</p>"; return; }
  const noItems = state.enemy.special === "noItems" || state.enemy.special === "alpaca";
  const noBooster = noItems || state.enemy.special === "noBooster" || state.enemy.special === "kaiooga";
  let items = "";
  if (!noItems && me.potions > 0) items += `<button class="item-btn ${selItem === "potion" ? "selected" : ""}" onclick="pickItem('potion')">ポーション（残り${me.potions}）</button>`;
  if (!noBooster && me.boosters > 0) items += `<button class="item-btn ${selItem === "booster" ? "selected" : ""}" onclick="pickItem('booster')">ブースター（残り${me.boosters}）</button>`;
  if (selItem) items += `<button class="item-btn" onclick="pickItem(null)">アイテムなしに戻す</button>`;
  // ポーション：回復する相手を大きなボタンで選ぶ（自分もOK）
  let potionTarget = "";
  if (selItem === "potion") {
    const targets = state.players.filter(p => p.alive);
    if (!selPotionTarget || !targets.some(p => p.id === selPotionTarget)) selPotionTarget = me.id;
    potionTarget = `<p class="myhp">ポーションで回復する相手を選んでね</p><div class="targets">${targets.map(p => `<button class="target-btn ${selPotionTarget === p.id ? "selected" : ""}" onclick="pickPotionTarget('${p.id}')">${p.id === me.id ? "自分" : esc(p.name)}（${esc(p.charName)}）❤ ${p.hp}/${p.maxHP}</button>`).join("")}</div><p class="note">ポーションを使うターンは回復のみで、攻撃はしません。回復は最大HPを超えてもOKです（オーバーヒール可）。</p>`;
  }
  // 壁：守る味方を大きなボタンで選ぶ（カード全体がタップ可能）。本人も通常通り戦う。
  // ドワーフのほか、ガチャで壁を獲得したキャラも使える（所持数が判定基準）。
  let wall = "";
  if (me.walls > 0 && !noItems) {
    const others = state.players.filter(p => p.id !== me.id && p.alive);
    wall = `<p class="myhp">壁（残り${me.walls}）：守る味方を選んでね</p><div class="targets">
      <button class="target-btn ${!selWall ? "selected" : ""}" onclick="pickWall(null)">壁を使わない</button>
      ${others.map(p => `<button class="target-btn ${selWall === p.id ? "selected" : ""}" onclick="pickWall('${p.id}')">${esc(p.name)}（${esc(p.charName)}）を守る ❤ ${p.hp}/${p.maxHP}</button>`).join("")}
    </div><p class="note">壁を使っても、あなた自身はいつも通りじゃんけんで戦います（敵へのダメージも自分のダメージも通常通り）。そのうえで、選んだ味方がそのターンに受けるダメージを代わりに引き受けます。</p>`;
  }
  box.innerHTML = `
    ${me.submitted ? `<p class="myhp">✅ 送信ずみ（ホストが締め切るまで変更できます）</p>` : ""}
    <p class="myhp">ターン${state.turn}：手を選んでね</p>
    <div class="hands" id="h1"></div>
    ${selItem === "booster" ? `<p class="myhp">ブースター2回目の手</p><div class="hands" id="h2"></div>` : ""}
    <div class="itemrow">${items}</div>
    ${potionTarget}
    ${wall}
    <button class="big wide" onclick="submitTurn()">${me.submitted ? "変更を送信" : "送信！"}</button>`;
  handButtonsHtml($("h1"), selHand, v => { selHand = v; renderPlayerAction(me); });
  if (selItem === "booster") handButtonsHtml($("h2"), selHand2, v => { selHand2 = v; renderPlayerAction(me); });
}
function pickItem(v) {
  selItem = v; if (v !== "booster") selHand2 = null;
  if (v !== "potion") selPotionTarget = null;
  const me = state.players.find(p => p.id === playerId);
  renderPlayerAction(me);
}
function pickWall(v) {
  selWall = v;
  const me = state.players.find(p => p.id === playerId);
  renderPlayerAction(me);
}
function pickPotionTarget(v) {
  selPotionTarget = v;
  const me = state.players.find(p => p.id === playerId);
  renderPlayerAction(me);
}

// ---------- 結果発表の演出の再生 ----------
function playHandReveal(hand, hand2) {
  const box = $("hand-reveal"), im1 = $("hr-hand1"), im2 = $("hr-hand2"), lab = $("hr-label");
  if (!box || !im1 || !HAND_IMG[hand]) return;
  if (revealTimer1) clearTimeout(revealTimer1);
  if (revealTimer2) clearTimeout(revealTimer2);
  if (shakeTimer) clearTimeout(shakeTimer);
  im1.src = HAND_IMG[hand];
  if (hand2 && HAND_IMG[hand2]) { im2.src = HAND_IMG[hand2]; im2.classList.remove("hidden"); }
  else im2.classList.add("hidden");
  lab.textContent = hand2 ? `敵の手は ${hand} ＋ ${hand2}！` : `敵の手は ${hand}！`;
  box.classList.remove("hidden", "out");
  // 表示中にもう一度呼ばれてもアニメーションが最初から再生されるようにする
  for (const el of [im1, im2, lab, box.querySelector(".hr-inner")]) {
    if (!el) continue;
    el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
  }
  // 軽い画面シェイクで勢いを付ける
  const main = document.querySelector("main");
  if (main) {
    main.classList.remove("shake"); void main.offsetWidth; main.classList.add("shake");
    shakeTimer = setTimeout(() => main.classList.remove("shake"), 500);
  }
  revealTimer1 = setTimeout(() => box.classList.add("out"), 1150);
  revealTimer2 = setTimeout(() => { box.classList.add("hidden"); box.classList.remove("out"); }, 1500);
}
function playHpAnim() {
  if (hpAnimToPct == null) return;
  const toPct = hpAnimToPct;
  hpAnimToPct = null;
  const delay = hpPopDelay;
  // 初期幅（旧HP）が一度描画されてから目標幅へ変えることで、CSSトランジションを確実に効かせる
  requestAnimationFrame(() => requestAnimationFrame(() => {
    setTimeout(() => {
      for (const f of document.querySelectorAll(".hpfill")) f.style.width = toPct + "%";
    }, delay);
  }));
}

// ---------- ポーリング ----------
function startPoll() {
  stopPoll();
  pollTimer = setInterval(async () => {
    if (!code) return;
    try {
      const j = await api(statePath());
      state = j.state; render();
    } catch { /* ルーム終了時などは無視 */ }
  }, 1500);
}
function stopPoll() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }
// 画面復帰時の即時同期：スマホではタブが裏に回る／画面ロックでポーリングのタイマーが止まることがあり、
// 戻ってきても古い画面（バトル入力等）のままになることがある。復帰した瞬間に最新状態を取り直し、
// タイマーが止まっていたら再起動して、フェーズ変化（ガチャ等）へ即座に切り替える。
async function syncNow() {
  if (!code || !role) return;
  const inRoom = ["view-host-room", "view-player-room", "view-char"].some(v => !$(v).classList.contains("hidden"));
  if (!inRoom) return;
  try {
    const j = await api(statePath());
    state = j.state; render();
  } catch { /* ルーム終了時などは無視 */ }
  startPoll();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncNow(); });
window.addEventListener("pageshow", () => { syncNow(); });
window.addEventListener("focus", () => { syncNow(); });

// ---------- BGM（Web Audio APIで生成するバトル風ループ曲） ----------
const bgm = { ctx: null, master: null, timer: null, nextTime: 0, step: 0, playing: false,
  enabled: (() => { try { return localStorage.getItem("tg-bgm") !== "off"; } catch { return true; } })() };
const BGM_BPM = 132;
const BGM_ROOTS = [55.00, 43.65, 65.41, 49.00];   // A1 / F1 / C2 / G1
const BGM_CHORDS = [
  [220.00, 261.63, 329.63],  // Am: A3 C4 E4
  [174.61, 220.00, 261.63],  // F:  F3 A3 C4
  [196.00, 261.63, 329.63],  // C:  G3 C4 E4
  [196.00, 246.94, 293.66],  // G:  G3 B3 D4
];
function bgmBtnUpdate() { const b = $("bgm-btn"); if (b) b.textContent = bgm.enabled ? "🔊 BGM ON" : "🔇 BGM OFF"; }
function bgmEnsureCtx() {
  if (bgm.ctx) return true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    bgm.ctx = new AC();
    bgm.master = bgm.ctx.createGain();
    bgm.master.gain.value = 0.14;
    bgm.master.connect(bgm.ctx.destination);
    return true;
  } catch { return false; }
}
function bgmTone(freq, t, dur, type, vol, slideTo) {
  const c = bgm.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(bgm.master);
  o.start(t); o.stop(t + dur + 0.05);
}
function bgmNoise(t, dur, vol, freq) {
  const c = bgm.ctx;
  const len = Math.max(1, (dur * c.sampleRate) | 0);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = "highpass"; f.frequency.value = freq;
  const g = c.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(bgm.master);
  src.start(t);
}
function bgmPlayStep(step, t) {
  const bar = ((step / 8) | 0) % 4, s = step % 8;
  const root = BGM_ROOTS[bar], chord = BGM_CHORDS[bar];
  if (s % 2 === 0) bgmTone(120, t, 0.12, "sine", 0.9, 40);        // キック
  if (s % 2 === 1) bgmNoise(t, 0.05, 0.10, 6000);                  // ハット
  if (s === 2 || s === 6) bgmNoise(t, 0.12, 0.22, 1500);           // スネア
  bgmTone(root, t, 0.2, "sawtooth", 0.30);                         // 駆動するベース
  if (s === 7) bgmTone(root * 2, t, 0.18, "sawtooth", 0.20);
  if (s % 2 === 0) bgmTone(chord[(step >> 1) % 3] * 2, t, 0.16, "square", 0.05); // リード（アルペジオ）
}
function bgmStart() {
  if (bgm.playing || !bgm.enabled) return;
  if (!bgmEnsureCtx()) return;
  try {
    if (bgm.ctx.state === "suspended") bgm.ctx.resume();
    bgm.playing = true;
    bgm.step = 0;
    bgm.nextTime = bgm.ctx.currentTime + 0.06;
    const stepDur = 60 / BGM_BPM / 2; // 8分音符
    bgm.timer = setInterval(() => {
      if (!bgm.playing) return;
      try {
        while (bgm.nextTime < bgm.ctx.currentTime + 0.25) {
          bgmPlayStep(bgm.step, bgm.nextTime);
          bgm.nextTime += stepDur;
          bgm.step = (bgm.step + 1) % 32;
        }
      } catch { bgmStop(); }
    }, 90);
  } catch { /* 音が出せない環境では静かに失敗 */ }
}
function bgmStop() {
  bgm.playing = false;
  if (bgm.timer) { clearInterval(bgm.timer); bgm.timer = null; }
  if (bgm.ctx) { try { bgm.ctx.suspend(); } catch {} }
}
function toggleBgm() {
  bgm.enabled = !bgm.enabled;
  try { localStorage.setItem("tg-bgm", bgm.enabled ? "on" : "off"); } catch {}
  bgmBtnUpdate();
  if (bgm.enabled) bgmStart(); else bgmStop();
}
// 自動再生制限対策：ユーザーの最初のタップ以降に再生開始
window.addEventListener("pointerdown", () => { if (bgm.enabled && !bgm.playing) bgmStart(); });

(async () => {
  META = await api("/api/meta");
  // 結果発表の演出で使う手の画像を先読みしておく（ポップ表示で遅れないように）
  for (const src of Object.values(HAND_IMG)) { const i = new Image(); i.src = src; }
  bgmBtnUpdate();
  refreshResume();
})();
