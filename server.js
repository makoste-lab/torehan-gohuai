// トレハン ゴーファイ 公開版サーバー（Node.js標準機能のみ・ゼロ依存）
// 状態はインメモリ（ルーム制）。リアルタイム性はクライアントのポーリングで実現。
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ALLIES, ALLY_BY_ID, ENEMIES, HANDS, judge, baseHP, capsFor } = require("./data");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const rooms = new Map();

const token = () => crypto.randomBytes(8).toString("hex");
const newCode = () => {
  let c;
  do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (rooms.has(c));
  return c;
};
const randHand = () => HANDS[Math.floor(Math.random() * HANDS.length)];

function initialEnemyHP(enemy, teamCount) {
  if (enemy.hpType === "base") {
    const b = baseHP(teamCount);
    return { hp: b.hp + enemy.modifier, estimated: b.estimated };
  }
  if (enemy.hpType === "teams") return { hp: teamCount, estimated: false };
  return { hp: null, estimated: false }; // none / storm は開始時に決まる
}

function createRoom(enemyId, teamCount) {
  const enemy = ENEMIES.find(e => e.id === enemyId);
  if (!enemy) return null;
  teamCount = Math.max(1, Math.min(30, parseInt(teamCount, 10) || 9));
  const { hp, estimated } = initialEnemyHP(enemy, teamCount);
  const room = {
    code: newCode(), hostToken: token(),
    enemy, teamCount, caps: capsFor(teamCount),
    phase: "lobby", // lobby | opening | battle | result | finished
    turn: 1,
    enemyHP: hp, enemyMaxHP: hp, hpEstimated: estimated,
    openingBonus: 0, stormBodies: null, stormBodyHP: null,
    representativeId: null, possessedId: null, pakkunTargetId: null,
    players: [], submissions: new Map(), lastResult: null,
    winner: null, log: [],
    createdAt: Date.now(),
  };
  room.log.push(`ルームを作成しました。敵：${enemy.name}／${teamCount}チーム`);
  rooms.set(room.code, room);
  return room;
}

function publicState(room, viewer) {
  const counts = {};
  for (const p of room.players) counts[p.charName] = (counts[p.charName] || 0) + 1;
  return {
    code: room.code, phase: room.phase, turn: room.turn,
    enemy: { id: room.enemy.id, name: room.enemy.name, img: room.enemy.img, note: room.enemy.note, special: room.enemy.special },
    teamCount: room.teamCount, caps: room.caps, charCounts: counts,
    enemyHP: room.enemyHP, enemyMaxHP: room.enemyMaxHP, hpEstimated: room.hpEstimated,
    openingBonus: room.openingBonus, stormBodies: room.stormBodies, stormBodyHP: room.stormBodyHP,
    representativeId: room.representativeId, possessedId: room.possessedId, pakkunTargetId: room.pakkunTargetId,
    nigedamaAllowance: room.enemy.special === "nigedama" ? Math.floor((room.turn - 1) / 2) : null,
    players: room.players.map(p => ({
      id: p.id, name: p.name, charId: p.charId, charName: p.charName,
      hp: p.hp, maxHP: p.maxHP, alive: p.alive, resting: p.resting,
      boosters: p.boosters, potions: p.potions, walls: p.walls,
      lateJoin: !!p.lateJoin, joinedHp: p.joinedHp != null ? p.joinedHp : null,
      submitted: room.submissions.has(p.id),
    })),
    submittedCount: room.submissions.size,
    lastResult: room.lastResult, winner: room.winner, log: room.log.slice(-30),
  };
}

function startBattle(room) {
  // パックンフラワーの指定チームを決定
  if (room.enemy.special === "pakkun" && room.players.length) {
    const t = room.players[Math.floor(Math.random() * room.players.length)];
    room.pakkunTargetId = t.id;
    room.log.push(`パックンフラワーの指定チームは「${t.name}」です。3回目に負けると一発パックン！`);
  }
  if (room.enemy.opening) {
    room.phase = "opening";
    room.representativeId = room.players.length ? room.players[0].id : null;
    room.log.push(room.enemy.special === "minions"
      ? "ミニオンズ：代表プレイヤーが開始前のじゃんけんをしてください。"
      : "ストームトルーパー：代表プレイヤーが開始前のじゃんけんをしてください。");
  } else {
    room.phase = "battle"; room.turn = 1;
    pickPossessed(room);
  }
}

function pickPossessed(room) {
  room.possessedId = null;
  if (room.enemy.special === "hanako") {
    const alive = room.players.filter(p => p.alive);
    if (alive.length) {
      const t = alive[Math.floor(Math.random() * alive.length)];
      room.possessedId = t.id;
      room.log.push(`花子さんが「${t.name}」にとりついた！`);
    }
  }
}

function resolveOpening(room, player, hand) {
  const enemyHand = randHand();
  const result = judge(hand, enemyHand); // プレイヤー視点
  let text = "";
  if (room.enemy.special === "minions") {
    const bonus = result === "win" ? 4 : result === "draw" ? 6 : 10;
    room.openingBonus = bonus;
    room.enemyHP += bonus; room.enemyMaxHP += bonus;
    text = `代表じゃんけん：${player.name} の ${hand} vs 敵 ${enemyHand} → ${result === "win" ? "かち" : result === "draw" ? "あいこ" : "まけ"}。敵HPに +${bonus} 上乗せ！`;
  } else if (room.enemy.special === "storm") {
    // 敵（システム）が勝ち=3体／あいこ=2体／負け=1体
    const bodies = result === "lose" ? 3 : result === "draw" ? 2 : 1;
    room.stormBodies = bodies;
    room.stormBodyHP = room.players.reduce((s, p) => s + ALLY_BY_ID[p.charId].win.damage, 0);
    room.enemyMaxHP = room.stormBodyHP * bodies;
    room.enemyHP = room.enemyMaxHP;
    text = `代表じゃんけん：${player.name} の ${hand} vs 敵 ${enemyHand}。ストームトルーパーは ${bodies} 体出現！（1体分のハート ${room.stormBodyHP}）`;
  }
  room.log.push(text);
  room.lastResult = { opening: true, text, playerHand: hand, enemyHand };
  room.phase = "battle"; room.turn = 1;
  pickPossessed(room);
  return text;
}

// 1プレイヤー分の基本効果を計算（アイテムなし通常攻撃）
// 戻り値 { enemyDmg, selfDmg, outcome }
function baseEffect(player, hand, enemyHand, room) {
  const ch = ALLY_BY_ID[player.charId];
  let outcome = judge(hand, enemyHand);
  // トリオ・ラビッタ: 3の倍数ターンはあいこも負けと同じ
  if (room.enemy.special === "rabita" && room.turn % 3 === 0 && outcome === "draw") outcome = "lose";
  const eff = ch[outcome];
  let enemyDmg = eff.target === "enemy" ? eff.damage : 0;
  let selfDmg = eff.target === "self" ? eff.damage : 0;
  // クレヨンしんちゃん: あいこすべて無効
  if (room.enemy.special === "shinchan" && outcome === "draw") { enemyDmg = 0; selfDmg = 0; }
  // プライムシューター: あいこ攻撃キャラのあいこ無効
  if (room.enemy.special === "shooter" && outcome === "draw" && ch.draw.target === "enemy") enemyDmg = 0;
  // バイキンマン: 3ターン目以降あいこ効果-1
  if (room.enemy.special === "baikin" && room.turn >= 3 && outcome === "draw") {
    enemyDmg = Math.max(0, enemyDmg - 1); selfDmg = Math.max(0, selfDmg - 1);
  }
  // ファイヤー・アルパカ: あいこ10 / まけ20（自分のダメージを上書き）
  if (room.enemy.special === "alpaca") {
    if (outcome === "draw") selfDmg = 10;
    if (outcome === "lose") selfDmg = 20;
  }
  return { enemyDmg, selfDmg, outcome };
}

function resolveTurn(room) {
  const enemy = room.enemy;
  const enemyHand = randHand();
  const enemyHand2 = randHand(); // ブースター2回目用（ブースター使用者共通）
  const entries = [];
  let totalEnemyDmg = 0;
  const winTeams = [];

  // まず全員分の素の計算
  for (const p of room.players) {
    const sub = room.submissions.get(p.id);
    const e = { playerId: p.id, name: p.name, charName: p.charName, hand: sub ? sub.hand : null,
      item: sub ? sub.item : null, outcome: null, enemyDmg: 0, selfDmg: 0, heal: 0,
      note: "", skipped: !sub || p.resting || !p.alive };
    if (!p.alive) e.note = "たおれている";
    else if (p.resting) e.note = "1回やすみ中";
    else if (!sub) e.note = "未送信（そのターンは行動なし）";
    entries.push(e);
    if (e.skipped) continue;

    if (sub.item === "potion") {
      const outcome = judge(sub.hand, enemyHand);
      e.outcome = outcome;
      e.heal = outcome === "win" ? 4 : outcome === "draw" ? 2 : 1;
      const t = room.players.find(x => x.id === (sub.potionTargetId || p.id)) || p;
      e.healTargetId = t.id; e.healTargetName = t.name;
    } else if (sub.item === "booster") {
      const r1 = baseEffect(p, sub.hand, enemyHand, room);
      const r2 = baseEffect(p, sub.hand2 || sub.hand, enemyHand2, room);
      e.outcome = r1.outcome; e.outcome2 = r2.outcome; e.hand2 = sub.hand2 || sub.hand;
      e.enemyDmg = r1.enemyDmg + r2.enemyDmg;
      e.selfDmg = Math.min(r1.selfDmg, r2.selfDmg); // 軽い方1回分だけ
    } else {
      const r = baseEffect(p, sub.hand, enemyHand, room);
      e.outcome = r.outcome; e.enemyDmg = r.enemyDmg; e.selfDmg = r.selfDmg;
    }
    if (e.outcome === "win") winTeams.push(e);
  }

  // 敵の特殊ルール（ダメージ集計系）
  if (enemy.special === "flying" && winTeams.length === 1) {
    winTeams[0].enemyDmg = 0; winTeams[0].note = "勝ちチームが1チームだけなのでダメージ無効";
  }
  if (enemy.special === "trump" && winTeams.length >= 2) {
    for (const e of winTeams) e.enemyDmg += (winTeams.length - 1);
  }
  if (enemy.special === "waluigi" && winTeams.length >= 3) {
    let maxE = null;
    for (const e of winTeams) if (!maxE || e.enemyDmg > maxE.enemyDmg) maxE = e;
    if (maxE && maxE.enemyDmg > 0) { maxE.note = "最大ダメージのチームは無効（ワルイージ）"; maxE.enemyDmg = 0; }
  }
  if (enemy.special === "giant" && room.turn % 3 === 0) {
    for (const e of entries) e.enemyDmg = 0;
    room.log.push("うつくしすぎるジャイアン：3回ごとのノーダメージ！");
  }
  if (enemy.special === "heavybaby" && room.turn % 3 === 0) {
    for (const e of entries) e.enemyDmg *= 2;
    room.log.push("ヘビー・ベビー・ベアー：3回ごとのダメージ倍化！");
  }

  for (const e of entries) totalEnemyDmg += e.enemyDmg;

  // 特殊攻撃（自分ダメージ追加）
  const waveEvents = [];
  const beamEvents = [];
  for (const e of entries) {
    if (e.skipped) continue;
    const p = room.players.find(x => x.id === e.playerId);
    if (enemy.special === "kaiooga" && room.turn % 4 === 0 && e.outcome) {
      e.waveDmg = e.outcome === "win" ? 1 : e.outcome === "draw" ? 2 : 4;
      e.selfDmg += e.waveDmg;
      e.note = (e.note ? e.note + "／" : "") + `こんげんのはどう！ 追加ダメージ ${e.waveDmg}`;
      waveEvents.push({ playerId: p.id, name: p.name, waveDmg: e.waveDmg });
    }
    if (enemy.special === "mewtwo" && room.turn % 3 === 0 && e.outcome === "lose") {
      e.beamDmg = 4;
      e.selfDmg += e.beamDmg;
      e.note = (e.note ? e.note + "／" : "") + `はかいこうせん！ 追加ダメージ ${e.beamDmg}`;
      beamEvents.push({ playerId: p.id, name: p.name, beamDmg: e.beamDmg });
    }
    if (enemy.special === "hanako" && room.possessedId === p.id && e.enemyDmg > 0) {
      e.selfDmg += e.enemyDmg;
      e.note = (e.note ? e.note + "／" : "") + `憑依：与えたダメージ ${e.enemyDmg} を自分も受けた`;
    }
    if (enemy.special === "pakkun" && room.turn === 3 && room.pakkunTargetId === p.id && e.outcome === "lose") {
      e.pakkun = true; e.note = (e.note ? e.note + "／" : "") + "一発パックン！";
    }
    if (enemy.special === "unko" && e.outcome === "draw") {
      e.restNext = true; e.note = (e.note ? e.note + "／" : "") + "さわってしまったショックで次の回やすみ";
    }
  }

  // 壁（ドワーフ）: 指定した味方の自分ダメージを肩代わり。実際に引き受けた時だけ消費。
  const wallEvents = [];
  for (const p of room.players) {
    const sub = room.submissions.get(p.id);
    if (!sub || !sub.wallTargetId || p.walls <= 0 || !p.alive) continue;
    const targetEntry = entries.find(e => e.playerId === sub.wallTargetId);
    const target = room.players.find(x => x.id === sub.wallTargetId);
    if (!targetEntry || !target || !target.alive) continue;
    if (targetEntry.selfDmg > 0 && !targetEntry.wallTakenBy) {
      const dmg = targetEntry.selfDmg;
      targetEntry.selfDmg = 0; targetEntry.wallTakenBy = p.id;
      const dwarfEntry = entries.find(e => e.playerId === p.id);
      if (dwarfEntry) { dwarfEntry.selfDmg += dmg; dwarfEntry.note = (dwarfEntry.note ? dwarfEntry.note + "／" : "") + `壁：${target.name} のダメージ ${dmg} を引き受けた`; }
      targetEntry.note = (targetEntry.note ? targetEntry.note + "／" : "") + `壁：${p.name} がダメージを引き受けてくれた`;
      p.walls -= 1;
      wallEvents.push({ dwarfId: p.id, targetId: target.id, damage: dmg });
    }
  }

  // HP反映
  const healEvents = [];
  for (const e of entries) {
    const p = room.players.find(x => x.id === e.playerId);
    if (e.heal) {
      // ポーションは選択した対象（自分または味方）を回復する
      const t = room.players.find(x => x.id === (e.healTargetId || e.playerId)) || p;
      const before = t.hp;
      t.hp = Math.min(t.maxHP, t.hp + e.heal);
      e.healApplied = t.hp - before;
      if (t.hp > 0 && !t.alive) t.alive = true; // そのターンにたおれた味方がポーションで助かった場合
      healEvents.push({ fromId: p.id, fromName: p.name, toId: t.id, toName: t.name, amount: e.healApplied });
    }
    if (e.selfDmg) p.hp -= e.selfDmg;
    if (e.pakkun) p.hp = 0;
    if (p.hp <= 0) { p.hp = 0; p.alive = false; }
    p.resting = !!e.restNext;
  }
  let victory = false, defeat = false;
  if (enemy.special === "nigedama") {
    const allowance = Math.floor((room.turn - 1) / 2);
    let loses = 0;
    for (const p of room.players) {
      const e = entries.find(x => x.playerId === p.id);
      if (!p.alive) continue;
      if (!e || e.skipped || e.outcome === "lose") loses += 1;
    }
    if (loses <= allowance) victory = true;
    room.log.push(`逃魂チェック：負け ${loses} チーム（許容 ${allowance}）→ ${victory ? "捕まえた！" : "まだ逃げられた…"}`);
  } else if (room.enemyHP != null) {
    room.enemyHP = Math.max(0, room.enemyHP - totalEnemyDmg);
    // スティッチ／セル: 3ターンごとにHPが倍に回復（上限は初期HP）
    if (enemy.special === "healdouble" && room.turn % 3 === 0 && room.enemyHP > 0) {
      room.enemyHP = Math.min(room.enemyMaxHP, room.enemyHP * 2);
      room.log.push(`${enemy.name}：HPが倍に回復した！`);
    }
    if (room.enemyHP <= 0) victory = true;
  }
  if (!victory && room.players.every(p => !p.alive)) defeat = true;

  if (waveEvents.length) {
    room.log.push(`ゲンシカイオーガの「こんげんのはどう」が発動！（${waveEvents.map(w => `${w.name} に +${w.waveDmg}`).join("、")}）`);
  }
  if (beamEvents.length) {
    room.log.push(`ミュウツーの「はかいこうせん」が発動！（${beamEvents.map(w => `${w.name} に追加ダメージ +${w.beamDmg}`).join("、")}）`);
  }
  for (const h of healEvents) {
    room.log.push(`ポーション：${h.fromName} が ${h.toName} を ${h.amount} 回復した`);
  }
  room.lastResult = { turn: room.turn, enemyHand, enemyHand2, entries, totalEnemyDmg, wallEvents, waveFired: waveEvents.length > 0, beamFired: beamEvents.length > 0, victory, defeat };
  room.log.push(`ターン${room.turn}：敵の手は ${enemyHand}。敵へのダメージ合計 ${totalEnemyDmg}${enemy.special === "nigedama" ? "" : `、敵HP ${room.enemyHP}`}`);
  room.submissions.clear();
  if (victory) { room.phase = "finished"; room.winner = "players"; room.log.push("勝利！おめでとう！"); }
  else if (defeat) { room.phase = "finished"; room.winner = "enemy"; room.log.push("全員たおれてしまった…"); }
  else room.phase = "result";
}

function itemsAllowed(room, item) {
  const s = room.enemy.special;
  if (s === "noItems" || s === "alpaca") return false;
  if (item === "booster" && (s === "noBooster" || s === "kaiooga")) return false;
  return true;
}

// ---------- HTTP ----------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".json": "application/json" };

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}
function readBody(req) {
  return new Promise(resolve => {
    let d = ""; req.on("data", c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(d || "{}")); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const parts = url.pathname.split("/").filter(Boolean);

  if (parts[0] === "api") {
    const body = req.method === "POST" ? await readBody(req) : {};
    // /api/meta
    if (parts[1] === "meta") return sendJSON(res, 200, { allies: ALLIES, enemies: ENEMIES });
    // /api/rooms
    if (parts[1] === "rooms" && req.method === "POST" && parts.length === 2) {
      const room = createRoom(body.enemyId, body.teamCount);
      if (!room) return sendJSON(res, 400, { error: "敵が見つかりません" });
      return sendJSON(res, 200, { code: room.code, hostToken: room.hostToken, state: publicState(room) });
    }
    const room = rooms.get(parts[2]);
    if (!room) return sendJSON(res, 404, { error: "そのコードのルームが見つかりませんでした" });
    const action = parts[3];
    const isHost = body.hostToken && body.hostToken === room.hostToken;
    const player = room.players.find(p => p.id === body.playerId && p.token === body.token);

    if (action === "state" && req.method === "GET") return sendJSON(res, 200, { state: publicState(room) });
    if (action === "join" && req.method === "POST") {
      if (room.phase === "finished") return sendJSON(res, 400, { error: "このルームは終了しました" });
      const ch = ALLY_BY_ID[body.charId];
      if (!ch) return sendJSON(res, 400, { error: "キャラが見つかりません" });
      const used = room.players.filter(p => p.charName === ch.name).length;
      if (used >= (room.caps[ch.name] || 0)) return sendJSON(res, 400, { error: `${ch.name}の枠はもういっぱいです（${room.caps[ch.name]}枠）` });
      if (room.players.length >= room.teamCount) return sendJSON(res, 400, { error: "チーム数がいっぱいです" });
      // 途中参戦（バトル開始後）：初期HP = 本来の最大HP ×（敵の残りHP ÷ 敵の初期HP）、切り上げ・最低1
      const lateJoin = room.phase !== "lobby";
      let startHp = ch.hp;
      if (lateJoin && room.enemyHP != null && room.enemyMaxHP) {
        startHp = Math.max(1, Math.ceil(ch.hp * (room.enemyHP / room.enemyMaxHP)));
      }
      const p = { id: "p" + token().slice(0, 8), token: token(), name: String(body.name || "ななし").slice(0, 20),
        charId: ch.id, charName: ch.name, hp: startHp, maxHP: ch.hp, alive: true, resting: false,
        boosters: ch.boosters, potions: ch.potions, walls: ch.walls,
        lateJoin, joinedHp: startHp };
      room.players.push(p);
      room.log.push(lateJoin
        ? `${p.name}（${ch.name}）が途中参戦しました（ハート ${startHp}/${ch.hp} でスタート）`
        : `${p.name}（${ch.name}）が参加しました`);
      return sendJSON(res, 200, { playerId: p.id, token: p.token, state: publicState(room) });
    }
    if (action === "start" && req.method === "POST") {
      if (!isHost) return sendJSON(res, 403, { error: "ホストだけが開始できます" });
      if (room.phase !== "lobby") return sendJSON(res, 400, { error: "すでに始まっています" });
      if (!room.players.length) return sendJSON(res, 400, { error: "プレイヤーがまだ参加していません" });
      startBattle(room);
      return sendJSON(res, 200, { state: publicState(room) });
    }
    if (action === "opening-submit" && req.method === "POST") {
      if (!player) return sendJSON(res, 403, { error: "プレイヤー確認ができません" });
      if (room.phase !== "opening" || room.representativeId !== player.id) return sendJSON(res, 400, { error: "代表じゃんけんの担当ではありません" });
      if (!HANDS.includes(body.hand)) return sendJSON(res, 400, { error: "手を選んでください" });
      resolveOpening(room, player, body.hand);
      return sendJSON(res, 200, { state: publicState(room) });
    }
    if (action === "submit" && req.method === "POST") {
      if (!player) return sendJSON(res, 403, { error: "プレイヤー確認ができません" });
      if (room.phase !== "battle") return sendJSON(res, 400, { error: "今は送信できません" });
      if (!player.alive) return sendJSON(res, 400, { error: "たおれているため行動できません" });
      if (player.resting) return sendJSON(res, 400, { error: "この回は1回やすみです" });
      if (!HANDS.includes(body.hand)) return sendJSON(res, 400, { error: "手を選んでください" });
      const item = body.item || null;
      // 送信し直し（変更）の場合は、前回の送信で消費したアイテムをいったん戻してから数え直す
      const prev = room.submissions.get(player.id);
      const availPotions = player.potions + (prev && prev.item === "potion" ? 1 : 0);
      const availBoosters = player.boosters + (prev && prev.item === "booster" ? 1 : 0);
      let potionTargetId = null;
      if (item === "potion") {
        if (!itemsAllowed(room, "potion")) return sendJSON(res, 400, { error: "この敵にはアイテムが使えません" });
        if (availPotions <= 0) return sendJSON(res, 400, { error: "ポーションがありません" });
        potionTargetId = body.potionTargetId || player.id;
        const t = room.players.find(p => p.id === potionTargetId);
        if (!t) return sendJSON(res, 400, { error: "回復する相手が見つかりません" });
        if (!t.alive) return sendJSON(res, 400, { error: "たおれているプレイヤーは回復できません" });
      }
      if (item === "booster") {
        if (!itemsAllowed(room, "booster")) return sendJSON(res, 400, { error: "この敵にはブースターが使えません" });
        if (availBoosters <= 0) return sendJSON(res, 400, { error: "ブースターがありません" });
        if (!HANDS.includes(body.hand2)) return sendJSON(res, 400, { error: "ブースターの2回目の手を選んでください" });
      }
      if (prev && prev.item === "potion") player.potions += 1;
      if (prev && prev.item === "booster") player.boosters += 1;
      if (item === "potion") player.potions -= 1;
      if (item === "booster") player.boosters -= 1;
      let wallTargetId = null;
      if (body.wallTargetId) {
        if (player.charId !== "dwarf") return sendJSON(res, 400, { error: "壁を使えるのはドワーフだけです" });
        if (!itemsAllowed(room, "wall")) return sendJSON(res, 400, { error: "この敵にはアイテムが使えません" });
        if (player.walls <= 0) return sendJSON(res, 400, { error: "壁はもうありません" });
        if (body.wallTargetId === player.id) return sendJSON(res, 400, { error: "自分の壁にはなれません" });
        const t = room.players.find(p => p.id === body.wallTargetId);
        if (!t) return sendJSON(res, 400, { error: "守る相手が見つかりません" });
        wallTargetId = body.wallTargetId;
      }
      room.submissions.set(player.id, { hand: body.hand, hand2: body.hand2 || null, item, wallTargetId, potionTargetId });
      // 全員そろったら自動で締め切り
      const active = room.players.filter(p => p.alive && !p.resting);
      if (active.every(p => room.submissions.has(p.id))) resolveTurn(room);
      return sendJSON(res, 200, { state: publicState(room) });
    }
    if (action === "close" && req.method === "POST") {
      if (!isHost) return sendJSON(res, 403, { error: "ホストだけが締め切れます" });
      if (room.phase !== "battle") return sendJSON(res, 400, { error: "締め切れる状態ではありません" });
      resolveTurn(room);
      return sendJSON(res, 200, { state: publicState(room) });
    }
    if (action === "next" && req.method === "POST") {
      if (!isHost) return sendJSON(res, 403, { error: "ホストだけが進められます" });
      if (room.phase !== "result") return sendJSON(res, 400, { error: "次のターンへ進める状態ではありません" });
      room.turn += 1; room.phase = "battle"; pickPossessed(room);
      return sendJSON(res, 200, { state: publicState(room) });
    }
    if (action === "end" && req.method === "POST") {
      if (!isHost) return sendJSON(res, 403, { error: "ホストだけが終了できます" });
      rooms.delete(room.code);
      return sendJSON(res, 200, { ok: true });
    }
    return sendJSON(res, 404, { error: "APIが見つかりません" });
  }

  // 静的ファイル
  let file = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not Found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, () => console.log(`トレハン ゴーファイ 公開版サーバー起動: http://localhost:${PORT}`));
