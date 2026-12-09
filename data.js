// トレハン ゴーファイ ゲームデータ（正本: ~/workspace/joykuru-battle-game/ の各JSON）
"use strict";

// 味方キャラ: win/draw/lose は {target: 'enemy'|'self', damage}
const ALLIES = [
  { id: "esper",    name: "エスパー",     hp: 12, img: "/img/allies/ally-0.jpg",
    win: { target: "enemy", damage: 4 }, draw: { target: "self", damage: 1 }, lose: { target: "self", damage: 2 },
    boosters: 2, potions: 1, walls: 0 },
  { id: "senshi",   name: "せんし",       hp: 16, img: "/img/allies/ally-1.jpg",
    win: { target: "enemy", damage: 2 }, draw: { target: "self", damage: 1 }, lose: { target: "self", damage: 2 },
    boosters: 1, potions: 1, walls: 0 },
  { id: "dwarf",    name: "ドワーフ",     hp: 24, img: "/img/allies/ally-2.jpg", // 壁追加に伴い20→24（2026-12-07承認）
    win: { target: "enemy", damage: 3 }, draw: { target: "self", damage: 2 }, lose: { target: "self", damage: 3 },
    boosters: 0, potions: 0, walls: 2 },
  { id: "princess", name: "プリンセス",   hp: 14, img: "/img/allies/ally-3.jpg",
    win: { target: "enemy", damage: 1 }, draw: { target: "self", damage: 1 }, lose: { target: "self", damage: 2 },
    boosters: 0, potions: 4, walls: 0 },
  { id: "ninja",    name: "にんじゃ",     hp: 12, img: "/img/allies/ally-4.jpg",
    win: { target: "enemy", damage: 1 }, draw: { target: "enemy", damage: 1 }, lose: { target: "self", damage: 1 },
    boosters: 0, potions: 0, walls: 0 },
  { id: "budoka",   name: "ぶどうか",     hp: 12, img: "/img/allies/ally-5.jpg",
    win: { target: "enemy", damage: 1 }, draw: { target: "enemy", damage: 2 }, lose: { target: "self", damage: 2 },
    boosters: 0, potions: 0, walls: 0 },
  { id: "mage",     name: "まほうつかい", hp: 10, img: "/img/allies/ally-6.jpg",
    win: { target: "enemy", damage: 3 }, draw: { target: "enemy", damage: 3 }, lose: { target: "self", damage: 2 },
    boosters: 1, potions: 0, walls: 0 },
];
const ALLY_BY_ID = Object.fromEntries(ALLIES.map(a => [a.id, a]));
const ALLY_BY_NAME = Object.fromEntries(ALLIES.map(a => [a.name, a]));

// 規定HP表（チーム数 → 敵の規定ハート）。11チームまでの表にある値が確定値。
const BASE_HP_TABLE = { 4: 12, 5: 15, 6: 19, 7: 23, 8: 28, 9: 33, 10: 39, 11: 45 };
// 表の外（1〜3、12以上）は推定値。12以上は伸びを緩やかにするため、1チームごとに+5で固定する。
function baseHP(teamCount) {
  if (BASE_HP_TABLE[teamCount] != null) return { hp: BASE_HP_TABLE[teamCount], estimated: false };
  if (teamCount < 4) return { hp: teamCount * 3, estimated: true }; // 1:3,2:6,3:9（推定）
  // 12以上: 45 + (チーム数 - 11) × 5（12:50, 13:55, …, 20:90）
  return { hp: 45 + (teamCount - 11) * 5, estimated: true };
}

// キャラ枠キャップ。基本枠（合計12）。12枠を超える分は拡張順に+1ずつ循環。
const BASE_CAPS = { "せんし": 3, "プリンセス": 3, "ドワーフ": 2, "エスパー": 1, "にんじゃ": 1, "ぶどうか": 1, "まほうつかい": 1 };
const EXPANSION_ORDER = ["せんし", "プリンセス", "ドワーフ", "ぶどうか", "にんじゃ", "せんし", "プリンセス", "まほうつかい", "エスパー"];
function capsFor(teamCount) {
  const caps = { ...BASE_CAPS };
  let total = Object.values(caps).reduce((a, b) => a + b, 0); // 12
  let i = 0;
  while (total < teamCount) {
    caps[EXPANSION_ORDER[i % EXPANSION_ORDER.length]] += 1;
    total += 1; i += 1;
  }
  return caps;
}

// 敵27体。hpType: 'base'（規定HP+modifier）/ 'teams'（HP=チーム数）/ 'none'（逃魂）/ 'storm'（ストームトルーパー）
const ENEMIES = [
  { slide: 4,  name: "プライベート・オクトパス", hpType: "base", modifier: 0,  note: "規定HP、スタンダード、アイテム通常通り", trait: "特殊ルールなし（スタンダード）", special: "none" },
  { slide: 5,  name: "わんシャッター",           hpType: "base", modifier: 0,  note: "規定HP（ホイミ関連のメモは廃止済みのため無視）", trait: "特殊ルールなし（スタンダード）", special: "none" },
  { slide: 6,  name: "サー・キラーウェール",     hpType: "base", modifier: 4,  note: "規定ハート+4、アイテム通常通り", trait: "特殊ルールなし（ハート+4）", special: "none" },
  { slide: 7,  name: "ジェネラル・シャーク",     hpType: "base", modifier: 8,  note: "規定ハート+8", trait: "特殊ルールなし（ハート+8）", special: "none" },
  { slide: 8,  name: "トリオ・ラビッタ",         hpType: "base", modifier: 3,  note: "規定ハート+3。3回ごとにあいこも負けと同じとする", trait: "3ターンごとにあいこも負け扱いになる", special: "rabita" },
  { slide: 9,  name: "フライング・フィート",     hpType: "base", modifier: 0,  note: "規定ハート。勝ちチームが1チームだけの場合、そのダメージは無効", trait: "勝ちが1チームだけだとそのダメージは無効", special: "flying" },
  { slide: 10, name: "う○こくん",               hpType: "base", modifier: 2,  note: "規定HP+2。あいこの時、次の回1回やすみ", trait: "あいこを出すと次のターン1回やすみ", special: "unko" },
  { slide: 11, name: "ヘビー・ベビー・ベアー",   hpType: "base", modifier: 0,  note: "規定HP。3回ごとに、味方が受けるダメージが倍化（この実装では3の倍数のターンに自分ダメージ×2。波動などの追加ダメージは対象外）", trait: "3ターンごとに味方の受けるダメージが2倍", special: "heavybaby" },
  { slide: 12, name: "うつくしすぎるジャイアン", hpType: "base", modifier: 3,  note: "規定HP+3。3回ごとにノーダメージ", trait: "3ターンごとに敵へのダメージが全無効", special: "giant" },
  { slide: 13, name: "プライムシューター",       hpType: "base", modifier: 2,  note: "規定HP+2。あいこが攻撃になるキャラ（にんじゃ・ぶどうか・まほうつかい）のあいこが無効", trait: "あいこで攻撃できるキャラのあいこが無効", special: "shooter" },
  { slide: 14, name: "バイキンマン",             hpType: "base", modifier: 2,  note: "規定HP+2。あいこ：初め設定通り、3回目からそれぞれ-1（この実装では3ターン目以降あいこ効果-1）", trait: "3ターン目からあいこの効果が-1される", special: "baikin" },
  { slide: 15, name: "こうこうせいの花子さん",   hpType: "base", modifier: 0,  note: "毎ターン1チームにとりつく（ターン中はホスト画面にだけ表示）。そのチームは自分が敵に与えたダメージと同じダメージを受ける", trait: "毎ターン1チームがとりつかれ、与えたダメージ分を自分も受ける", special: "hanako" },
  { slide: 16, name: "スティッチ",               hpType: "base", modifier: 3,  note: "規定HP+3。3ターンごとにその時点のHPの倍に回復（上限は初期HP）", trait: "3ターンごとにHPが倍に回復する", special: "healdouble" },
  { slide: 17, name: "クレヨンしんちゃん",       hpType: "base", modifier: 0,  note: "規定HP。あいこ：すべて無効", trait: "あいこはすべて無効", special: "shinchan" },
  { slide: 18, name: "パックンフラワー",         hpType: "teams", modifier: 0, note: "ハート：チーム数。3回目に指定されたチームが負けたら一発パックン（即アウト）", trait: "HPはチーム数分だけ。3ターン目に指定チームが負けると即アウト", special: "pakkun" },
  { slide: 19, name: "プレジデント・トランプ",   hpType: "base", modifier: 25, note: "規定HP+25。勝ちチームが増える毎に与えるダメージが増える（勝ちチーム数-1 を各勝ちチームのダメージに加算）", trait: "勝ちチームが多いほど与えるダメージが増える", special: "trump" },
  { slide: 20, name: "ワルイージ",               hpType: "base", modifier: 4,  note: "規定HP+4。勝ちチームが3チーム以上の場合、その時の最大ダメージのチームは無効", trait: "勝ちが3チーム以上だと最大ダメージのチームが無効", special: "waluigi" },
  { slide: 21, name: "ワリオ",                   hpType: "base", modifier: 5,  note: "規定HP+5（アイテム制限のメモは廃止済みアイテムに関するもののため無視し、アイテム通常通り）", trait: "特殊ルールなし（ハート+5）", special: "none" },
  { slide: 22, name: "クッパ",                   hpType: "base", modifier: 8,  note: "規定ハート+8。ブースター使えない", trait: "ブースター禁止", special: "noBooster" },
  { slide: 23, name: "ミニオンズ",               hpType: "base", modifier: 0,  note: "バトル前に代表が1回じゃんけん：かち+4／あいこ+6／まけ+10 を規定HPに上乗せ", trait: "開始前の代表じゃんけんで敵HPが上乗せされる", special: "minions", opening: "minions" },
  { slide: 24, name: "セル",                     hpType: "base", modifier: 10, note: "規定ハート+10。3ターンごとにその時点のHPの倍に回復（上限は初期HP）", trait: "3ターンごとにHPが倍に回復する", special: "healdouble" },
  { slide: 25, name: "ゲンシカイオーガ",         hpType: "base", modifier: 15, note: "規定HP+15。ブースター使えない。4ターンごとに『こんげんのはどう』：そのターンは敵にダメージが入らず、味方の被ダメージは波動分のみ（かち1、あいこ2、まけ4。キャラ固有の自分ダメージは適用されない）", trait: "ブースター禁止。4ターンごとはどう（そのターンは敵にダメージが入らない）", special: "kaiooga" },
  { slide: 27, name: "ミュウツー",               hpType: "base", modifier: 15, note: "規定ハート+15。3ターン毎に破壊光線、じゃんけん負けの場合-4", trait: "3ターンごとに破壊光線（負けた人に+4ダメージ）", special: "mewtwo" },
  { slide: 28, name: "逃魂（にげたま）",         hpType: "none", modifier: 0,  note: "HPなし。全チーム同時に負けなしで勝利。緩和はじゃんけん2回ごとに-1（1〜2回目は負け0まで、3〜4回目は負け1まで…）", trait: "HPなし。全チーム同時に負けなしで勝利", special: "nigedama" },
  { slide: 29, name: "ファイヤー・アルパカ",     hpType: "teams", modifier: 0, note: "ハート（チーム数）。あいこ10ダメ、負け20ダメ、アイテムなし", trait: "アイテム全禁止。あいこ10ダメ・負け20ダメ", special: "alpaca" },
  { slide: 30, name: "ストームトルーパー",       hpType: "storm", modifier: 0, note: "1体分のハート＝全チームの総攻撃力。最初に代表者とじゃんけん：敵（システム）が勝ち=3体／あいこ=2体／負け=1体。全て倒せば勝利", trait: "開始前の代表じゃんけんで体の数が決まる（1〜3体）", special: "storm", opening: "storm" },
  { slide: 31, name: "わるサンタ",               hpType: "base", modifier: 3,  note: "規定HP+3。アイテム全く使えない", trait: "アイテム全禁止", special: "noItems" },
];
ENEMIES.forEach((e, i) => {
  e.id = "e" + i;
  const ext = { 8: "gif", 11: "gif", 12: "gif", 14: "gif", 16: "gif", 28: "gif" }[e.slide] ||
              ([4,5,6,7,10,13,20,22,23,31].includes(e.slide) ? "png" : "jpg");
  e.img = `/img/enemies/slide-${e.slide}.${ext}`;
});

const HANDS = ["グー", "チョキ", "パー"];
// a が b に勝つか: グー>チョキ, チョキ>パー, パー>グー
function judge(playerHand, enemyHand) {
  if (playerHand === enemyHand) return "draw";
  if ((playerHand === "グー" && enemyHand === "チョキ") ||
      (playerHand === "チョキ" && enemyHand === "パー") ||
      (playerHand === "パー" && enemyHand === "グー")) return "win";
  return "lose";
}

module.exports = { ALLIES, ALLY_BY_ID, ALLY_BY_NAME, ENEMIES, HANDS, judge, baseHP, capsFor, BASE_CAPS, EXPANSION_ORDER };
