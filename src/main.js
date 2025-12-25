// FINAL v1.5 COMPLETE PATCH
// 포함 내용:
// ✅ 보스 잔존 버그 해결 (GameOver/Retry 시 이전 보스 완전 제거)
// ✅ QUIT 누른 뒤 다시 시작 안 되는 버그 해결 (씬 전환 순서 수정)
// ✅ 보스전 난이도 완화: 보스방에서 주기적으로 랜덤 하트 스폰
// ✅ 칼 공격이 보스에 안 먹는 느낌 개선: 보스는 판정 거리 보정(+몸집 고려)
// ✅ 아이템이 갑자기 움직여서 화면 밖으로 사라짐 방지(월드바운드+드래그+벽 충돌)
// ✅ 적 추적 강화(감지/이탈 반경+속도 상향)
// ✅ 적 “증발” 방지(끼임 watchdog 텔포 제거 + 월드바운드)

const W = 960, H = 540;

// ====== DESIGN CONSTANTS ======
const MAX_HEARTS = 4;

const SCORE_KILL_ENEMY = 100;
const SCORE_BREAK_POT = 10;
const SCORE_RUBY = 50;
const SCORE_BOSS = 1000;

const GAMEOVER_PENALTY = 500;
const RANKING_KEY = "zelda_local_ranking_v1";
const RANKING_SIZE = 5;

const ENEMY_HP = 2;   // 2타 킬
const PLAYER_DMG = 1;

// ✅ 적 추적 체감 강화
const ENEMY_DETECT_R = 320;
const ENEMY_LEASH_R  = 520;
const ENEMY_SPEED    = 120;

const PLAYER_SPEED = 190;
const PLAYER_INVULN_MS = 800;


// ✅ Archer (NEW)
const ARCHER_AGGRO_R      = 220;
const ARCHER_ATTACK_R     = 200;
const ARCHER_KEEP_MIN     = 120;
const ARCHER_KEEP_MAX     = 140;
const ARCHER_SPEED        = 80;
const ARCHER_SHOT_CD_MS   = 1200;
const ARCHER_BULLET_SPEED = 160;
const ARCHER_BULLET_LIFE  = 1600;
const ARCHER_BULLET_KEY   = "archer_bullet";

// ✅ Stage별 궁수 수(대체, 고정)
function archerCountForStage(stageNum) {
  if (stageNum >= 5 && stageNum <= 7) return 1;
  if (stageNum >= 8 && stageNum <= 10) return 2;
  return 0;
}

// ✅ “safeSpawns” 안에서 사용할 고정 슬롯 플랜 (랜덤 0%)
// 숫자는 safeSpawns의 인덱스(0,1,2,3...)
// stage별 총 적 수/위치가 항상 동일(새로고침해도 동일)
const STAGE_SPAWN_PLAN = {
  1:  { archers: [],     enemies: [0,1,2] },
  2:  { archers: [],     enemies: [0,1,2,3] },
  3:  { archers: [],     enemies: [0,1,2,3] },
  4:  { archers: [],     enemies: [0,1,2,3,4] },

  5:  { archers: [3],    enemies: [0,1,2,4] },        // 궁수 1 + 근접 4
  6:  { archers: [3],    enemies: [0,1,2,4,5] },      // (safeSpawns 많으면 더 나옴)
  7:  { archers: [2],    enemies: [0,1,3,4,5] },

  8:  { archers: [2,3],  enemies: [0,1,4,5] },        // 궁수 2 + 근접 4
  9:  { archers: [1,3],  enemies: [0,2,4,5,6] },
  10: { archers: [1,2],  enemies: [0,3,4,5,6] },
};



// ✅ 근접감 + 명중감 개선
const ATTACK_RANGE = 60;     // 48~56 사이가 좋음 (현재 56)
const ATTACK_ARC_DEG = 120;
const ATTACK_MS = 120;
const ATTACK_COOLDOWN_MS = 240;

const ITEM_LIFETIME_MS = 8000;

// ✅ 보스
const BOSS_HP = 24;
const BOSS_PHASE1 = 16;
const BOSS_PHASE2 = 8;

// ✅ 보스방 하트 스폰 (난이도 완화)
const BOSS_HEART_MIN_MS = 8000;
const BOSS_HEART_MAX_MS = 12000;
const BOSS_HEART_DESPAWN_MS = 6500;

// ====== IMAGE-READY KEYS ======
const K = {
  player: "player",
  enemy: "enemy",
  archer: "archer",
  boss: "boss",
  pot: "pot",
  ruby: "ruby",
  heart: "heart",
  door: "door",
};

// ======================================================
// Helpers
// ======================================================
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function fmtScore(n) { return String(Math.max(0, n|0)).padStart(6, "0"); }

function angleDiffRad(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function quantize8Direction(angleRad) {
  const step = (Math.PI * 2) / 8;
  const idx = Math.round(angleRad / step);
  return idx * step;
}

function loadRanking() {
  try {
    const raw = localStorage.getItem(RANKING_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter(x => x && typeof x.id === "string" && typeof x.score === "number");
  } catch {
    return [];
  }
}

function saveRanking(arr) {
  try { localStorage.setItem(RANKING_KEY, JSON.stringify(arr)); } catch {}
}

function addRankingRecord(id5, score) {
  const clean = (id5 || "").replace(/\D/g, "").slice(0,5);
  if (clean.length !== 5) return;
  const arr = loadRanking();
  arr.push({ id: clean, score: score|0, ts: Date.now() });
  arr.sort((a,b) => b.score - a.score || a.ts - b.ts);
  saveRanking(arr.slice(0, RANKING_SIZE));
}

// ======================================================
// Room patterns (A/B/C) - 밀폐 공간 X
// ======================================================
function getPatternForStage(stage) {
  const mod = (stage - 1) % 3;
  return mod === 0 ? "A" : mod === 1 ? "B" : "C";
}

const DOOR_POS = { x: W/2, y: 56 };
const PLAYER_START = { x: W/2, y: H-90 };

function buildRoomLayout(pattern) {
  const doorGap = 120;
  const topLeft  = { x: (W - doorGap)/4,      y: 16, w: (W - doorGap)/2, h: 32 };
  const topRight = { x: W - (W - doorGap)/4,  y: 16, w: (W - doorGap)/2, h: 32 };

  const walls = [
    topLeft, topRight,
    { x: W/2, y: H-16, w: W, h: 32 },
    { x: 16, y: H/2, w: 32, h: H },
    { x: W-16, y: H/2, w: 32, h: H },
  ];

  if (pattern === "A") {
    walls.push({ x: W/2, y: H/2, w: 160, h: 80 });
  } else if (pattern === "B") {
    walls.push({ x: W/2, y: H/2, w: 140, h: 60 });
    walls.push({ x: W/2 - 240, y: H/2, w: 80, h: 180 });
    walls.push({ x: W/2 + 240, y: H/2, w: 80, h: 180 });
  } else {
    walls.push({ x: W/2, y: H/2 - 120, w: 520, h: 50 });
    walls.push({ x: W/2, y: H/2 + 120, w: 520, h: 50 });
  }

  let potSlots = [];
  if (pattern === "A") {
    potSlots = [
      { x: W/2 - 180, y: H/2 - 120 },
      { x: W/2 + 180, y: H/2 - 120 },
      { x: W/2 - 220, y: H/2 + 80 },
      { x: W/2 + 220, y: H/2 + 80 },
      { x: W/2 - 60,  y: H/2 + 150 },
      { x: W/2 + 60,  y: H/2 + 150 },
    ];
  } else if (pattern === "B") {
    potSlots = [
      { x: W/2,       y: H/2 - 170 },
      { x: W/2,       y: H/2 + 170 },
      { x: W/2 - 320, y: H/2 - 60 },
      { x: W/2 - 320, y: H/2 + 60 },
      { x: W/2 + 320, y: H/2 - 60 },
      { x: W/2 + 320, y: H/2 + 60 },
    ];
  } else {
    potSlots = [
      { x: W/2 - 240, y: H/2 },
      { x: W/2 + 240, y: H/2 },
      { x: W/2 - 360, y: H/2 - 170 },
      { x: W/2 + 360, y: H/2 - 170 },
      { x: W/2 - 360, y: H/2 + 170 },
      { x: W/2 + 360, y: H/2 + 170 },
    ];
  }

  const enemySpawns = [
    { x: 140, y: 120 },
    { x: W-140, y: 120 },
    { x: 140, y: H-160 },
    { x: W-140, y: H-160 },
    { x: W/2, y: 140 },
    { x: W/2 - 220, y: H/2 },
    { x: W/2 + 220, y: H/2 },
    { x: W/2, y: H-180 },
  ];

  return { walls, potSlots, enemySpawns };
}

function potCountForStage(stage) {
  if (stage >= 1 && stage <= 3) return 2;
  if (stage >= 4 && stage <= 6) return 3;
  if (stage >= 7 && stage <= 10) return 4;
  return 0;
}

function enemyCountForStage(stage) {
  if (stage === 1) return 2;
  if (stage === 2) return 3;
  if (stage === 3) return 4;
  if (stage === 4) return 5;
  if (stage >= 5 && stage <= 10) return 6;
  return 0;
}

// ======================================================
// BootScene
// ======================================================
class BootScene extends Phaser.Scene {
  constructor(){ super("BootScene"); }

  preload() {
    // 4방향 텍스처(방향 전환용 키)
    this.load.image("player_down",  "assets/sprites/player_down.png");
    this.load.image("player_up",    "assets/sprites/player_up.png");
    this.load.image("player_left",  "assets/sprites/player_left.png");
    this.load.image("player_right", "assets/sprites/player_right.png");
    this.load.image("enemy", "assets/sprites/enemy.png");
    this.load.image("boss", "assets/sprites/boss.png");
    this.load.image("archer", "assets/sprites/archer.png");




    
  }

  create() {
    this.createPlaceholderIfMissing(K.player, 32, 32, (g)=>{ g.fillStyle(0x7dd3fc); g.fillCircle(16,16,14); g.fillStyle(0x0b1020); g.fillCircle(21,13,2); });
    this.createPlaceholderIfMissing(K.enemy,  32, 32, (g)=>{ g.fillStyle(0xf87171); g.fillRoundedRect(4,4,24,24,6); });
    this.createPlaceholderIfMissing(K.pot,    28, 28, (g)=>{ g.fillStyle(0xa78bfa); g.fillRoundedRect(4,6,20,18,6); g.fillStyle(0x0b1020); g.fillRect(10,4,8,4); });
    this.createPlaceholderIfMissing(K.ruby,   18, 18, (g)=>{ g.fillStyle(0x34d399); g.fillTriangle(9,0, 18,9, 9,18); g.fillTriangle(9,0, 0,9, 9,18); });
    this.createPlaceholderIfMissing(K.heart,  18, 18, (g)=>{ g.fillStyle(0xfb7185); g.fillCircle(6,7,5); g.fillCircle(12,7,5); g.fillTriangle(2,9, 16,9, 9,17); });
    this.createPlaceholderIfMissing(K.door,   40, 40, (g)=>{ g.fillStyle(0x94a3b8); g.fillRoundedRect(6,6,28,28,6); g.fillStyle(0x0b1020); g.fillCircle(26,20,2); });
    this.createPlaceholderIfMissing(K.archer, 32, 32, (g) => {
  g.fillStyle(0x22c55e);
  g.fillRoundedRect(4,4,24,24,6);
  g.fillStyle(0x0b1020);
  g.fillRect(18,8,10,3);
});


    this.scene.start("TitleScene");
  }

  createPlaceholderIfMissing(key, w, h, drawFn) {
    if (this.textures.exists(key)) return;
    const g = this.make.graphics({ x: 0, y: 0, add: false });
    drawFn(g);
    g.generateTexture(key, w, h);
    g.destroy();
  }
}

// ======================================================
// TitleScene
// ======================================================
class TitleScene extends Phaser.Scene {
  constructor(){ super("TitleScene"); }

  create() {
    this.cameras.main.setBackgroundColor(0x0b1020);

    this.add.text(W/2, 140, "잴다의 전설", {
  fontSize: "60px",
  color: "#fef3c7",   // 살짝 금빛
  fontStyle: "bold",
  letterSpacing: 6,
  shadow: {
    offsetX: 4,
    offsetY: 4,
    color: "#1f2933",
    blur: 6,
    fill: true
  }
}).setOrigin(0.5);

this.add.text(W/2, 190, "A Hero’s First Journey", {
  fontSize: "20px",
  color: "#e5e7eb",
  letterSpacing: 2
}).setOrigin(0.5);


    this.makeButton(W/2, 290, "▶ GAME START", () => {
      this.registry.set("sessionScore", 0);
      this.registry.set("stage", 1);
      this.registry.set("hearts", MAX_HEARTS);
      this.scene.start("GameScene");
      this.scene.launch("UIScene");
    });

    this.makeButton(W/2, 360, "📊 VIEW RANKING", () => {
      this.scene.start("RankingScene");
    });

    this.add.text(W/2, 460,
      "Move: Arrow/WASD (4-dir)  |  Attack: Mouse Click (8-dir)\nQUIT 버튼으로 언제든 종료 (기록 없음)",
      { fontSize: "14px", color: "#9ca3af", align: "center" }
    ).setOrigin(0.5);
  }

  makeButton(x,y,label,onClick) {
    const t = this.add.text(x, y, label, {
      fontSize: "28px", color: "#a7f3d0"
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    t.on("pointerover", () => t.setScale(1.05));
    t.on("pointerout",  () => t.setScale(1.0));
    t.on("pointerdown", onClick);
    return t;
  }
}

// ======================================================
// RankingScene
// ======================================================
class RankingScene extends Phaser.Scene {
  constructor(){ super("RankingScene"); }

  create() {
    this.cameras.main.setBackgroundColor(0x0b1020);

    this.add.text(W/2, 90, "RANKING (LOCAL)", {
      fontSize: "40px", color: "#e5e7eb", fontStyle: "bold"
    }).setOrigin(0.5);

    const list = loadRanking();
    const startY = 160;
    for (let i=0; i<RANKING_SIZE; i++) {
      const row = list[i];
      const txt = row
        ? `${i+1}.  ${row.id}    ${fmtScore(row.score)}`
        : `${i+1}.  -----    ------`;
      this.add.text(W/2, startY + i*44, txt, {
        fontSize: "26px", color: row ? "#fbbf24" : "#6b7280"
      }).setOrigin(0.5);
    }

    const back = this.add.text(W/2, 470, "[ BACK ]", {
      fontSize: "26px", color: "#93c5fd"
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    back.on("pointerdown", () => this.scene.start("TitleScene"));
  }
}

// ======================================================
// WinScene
// ======================================================
class WinScene extends Phaser.Scene {
  constructor(){ super("WinScene"); }

  create(data) {
    this.cameras.main.setBackgroundColor(0x0b1020);

    const score = (data && typeof data.score === "number") ? data.score|0 : 0;

    this.add.text(W/2, 120, "YOU WIN!", {
      fontSize: "64px", color: "#a7f3d0", fontStyle: "bold"
    }).setOrigin(0.5);

    this.add.text(W/2, 200, `SCORE: ${fmtScore(score)}`, {
      fontSize: "28px", color: "#e5e7eb"
    }).setOrigin(0.5);

    this.add.text(W/2, 260, "ENTER YOUR ID (5 DIGITS)", {
      fontSize: "18px", color: "#9ca3af"
    }).setOrigin(0.5);

    for (let i=0;i<5;i++){
      this.add.rectangle(W/2 - 120 + i*60, 320, 48, 56, 0x111827).setStrokeStyle(2, 0x334155);
    }
    const digitsText = this.add.text(W/2, 320, "_____",
      { fontSize: "38px", color: "#fbbf24", letterSpacing: 14 }
    ).setOrigin(0.5);

    let digits = "";
    const updateDigits = () => {
      const padded = (digits + "_____").slice(0,5);
      digitsText.setText(padded);
    };
    updateDigits();

    const done = () => {
      addRankingRecord(digits, score);
      this.scene.start("RankingScene");
    };

    this.input.keyboard.on("keydown", (ev) => {
      const k = ev.key;
      if (/^\d$/.test(k) && digits.length < 5) {
        digits += k;
        updateDigits();
        if (digits.length === 5) done();
      } else if (k === "Backspace" && digits.length > 0) {
        digits = digits.slice(0, -1);
        updateDigits();
      } else if (k === "Enter" && digits.length === 5) {
        done();
      }
    });

    this.add.text(W/2, 410, "Backspace: delete", { fontSize:"14px", color:"#6b7280" }).setOrigin(0.5);
  }
}

// ======================================================
// UIScene
// ======================================================
class UIScene extends Phaser.Scene {
  constructor(){ super("UIScene"); }

  create() {
    this.stageText = this.add.text(20, 14, "", { fontSize: "20px", color: "#e5e7eb" }).setDepth(1000);
    this.scoreText = this.add.text(W-20, 14, "", { fontSize: "20px", color: "#e5e7eb" }).setOrigin(1,0).setDepth(1000);

    this.hearts = [];
    for (let i=0;i<MAX_HEARTS;i++){
      const s = this.add.image(28 + i*26, 52, K.heart).setDepth(1000);
      this.hearts.push(s);
    }

    const quit = this.add.text(W-20, 50, "QUIT", {
      fontSize:"20px",
      color:"#f87171",
      backgroundColor:"#111827",
      padding:{left:10,right:10,top:6,bottom:6}
    }).setOrigin(1,0).setDepth(1000).setInteractive({ useHandCursor:true });

    // ✅ QUIT 버그 해결: 씬 전환 순서가 핵심
    quit.on("pointerdown", () => {
      this.registry.set("sessionScore", 0);
      this.registry.set("stage", 1);
      this.registry.set("hearts", MAX_HEARTS);

      // Title 먼저 띄우고, 그 다음 정리
      this.scene.start("TitleScene");
      this.scene.stop("GameScene");
      this.scene.stop("UIScene");
    });

    const game = this.scene.get("GameScene");
    game.events.on("hud:update", this.refreshHUD, this);

    this.refreshHUD();
  }

  refreshHUD() {
    const stage = this.registry.get("stage") ?? 1;
    const score = this.registry.get("sessionScore") ?? 0;
    const hearts = this.registry.get("hearts") ?? MAX_HEARTS;

    this.stageText.setText(stage === 11 ? "BOSS STAGE" : `STAGE ${stage}`);
    this.scoreText.setText(`SCORE: ${fmtScore(score)}`);

    for (let i=0;i<MAX_HEARTS;i++){
      this.hearts[i].setAlpha(i < hearts ? 1 : 0.25);
    }
  }
}

// ======================================================
// GameScene
// ======================================================
class GameScene extends Phaser.Scene {
  constructor(){ super("GameScene"); }


  getSafeEnemySpawns(layout) {
  const spawns = layout.enemySpawns || [];
  const safe = [];

  // ✅ 랜덤 없이 "순서대로" 검사 → 항상 같은 safe 목록 생성
  for (let i = 0; i < spawns.length; i++) {
    const sp = spawns[i];

    // 더미로 벽/항아리 겹침 검사(있을 때만)
    if (this.isOverlappingStatics) {
      const dummy = this.physics.add.sprite(sp.x, sp.y, K.enemy);
      dummy.setVisible(false);
      dummy.body.setSize(18, 18, true);

      const bad = this.isOverlappingStatics(dummy);
      dummy.destroy();

      if (!bad) safe.push(sp);
    } else {
      // isOverlappingStatics가 없으면 어쩔 수 없이 전부 허용
      safe.push(sp);
    }
  }

  // safe가 너무 적으면(맵이 특이한 경우) 원본을 fallback
  return safe.length > 0 ? safe : spawns;
}


  create() {
    this.cameras.main.setBackgroundColor(0x0b1020);

    this.cursors = this.input.keyboard.createCursorKeys();
    this.keys = this.input.keyboard.addKeys("W,A,S,D");

    this.wallGroup  = this.physics.add.staticGroup();
    this.potGroup   = this.physics.add.staticGroup();
    this.enemyGroup = this.physics.add.group();
    this.itemGroup  = this.physics.add.group();

    this.door = null;

    this.player = this.physics.add.sprite(PLAYER_START.x, PLAYER_START.y, K.player);
    this.lastDir = "down";

    // 시작 텍스처를 확실히 down으로 고정 (없어도 에러 안 나게 안전 체크)
  if (this.textures.exists("player_down")) this.player.setTexture("player_down");

    this.player.setScale(2);
    this.player.setCollideWorldBounds(true);
    this.player.body.setSize(20, 20, true);
    this.player.setDepth(10);

    this.attackCooldownUntil = 0;
    this.invulnUntil = 0;
    this.overlay = null;

    // collisions
    this.physics.add.collider(this.player, this.wallGroup);
    this.physics.add.collider(this.player, this.potGroup);

    this.physics.add.collider(this.enemyGroup, this.wallGroup);
    this.physics.add.collider(this.enemyGroup, this.potGroup);

    // ✅ 아이템이 벽에 막히고 튀다 멈추게
    this.physics.add.collider(this.itemGroup, this.wallGroup);

    this.physics.add.overlap(this.player, this.itemGroup, (p, item) => this.pickItem(item));

    // attack
    this.input.on("pointerdown", (p) => this.tryAttack(p));

    this.loadStage(this.registry.get("stage") ?? 1);
    this.events.emit("hud:update");



        // ✅ Archer projectiles
    this.enemyProjectiles = this.physics.add.group();

    if (!this.textures.exists(ARCHER_BULLET_KEY)) {
      const gg = this.add.graphics();
      gg.fillStyle(0xfde047, 1);
      gg.fillCircle(4, 4, 4);
      gg.generateTexture(ARCHER_BULLET_KEY, 8, 8);
      gg.destroy();
    }

    this.physics.add.collider(this.enemyProjectiles, this.wallGroup, (b) => { if (b && b.active) b.destroy(); });
    this.physics.add.collider(this.enemyProjectiles, this.potGroup,  (b) => { if (b && b.active) b.destroy(); });

    this.physics.add.overlap(this.player, this.enemyProjectiles, (p, b) => {
      if (!b || !b.active) return;
      b.destroy();
      this.playerHit();
    });

  }

  // ---------- Stage loading ----------
  loadStage(stage) {
    this.clearStage();

    this.registry.set("stage", stage);

    this.player.setPosition(PLAYER_START.x, PLAYER_START.y);
    this.player.setVelocity(0,0);

    // 스테이지 시작 시 체력 풀(설계)
    this.registry.set("hearts", MAX_HEARTS);

    if (stage === 11) this.buildBossStage();
    else this.buildNormalStage(stage);

    this.events.emit("hud:update");
  }

  clearStage() {
    // ✅ 타이머 정리(보스 하트)
    if (this.bossHeartTimer) {
      this.bossHeartTimer.remove();
      this.bossHeartTimer = null;
    }
    if (this.bossHeart && this.bossHeart.active) {
      this.bossHeart.destroy();
      this.bossHeart = null;
    }

    this.wallGroup.clear(true, true);
    this.potGroup.clear(true, true);
    this.enemyGroup.clear(true, true);
    this.itemGroup.clear(true, true);

    if (this.door) { this.door.destroy(); this.door = null; }

    // ✅ 보스 UI 정리
    if (this.bossBarBg) { this.bossBarBg.destroy(); this.bossBarBg = null; }
    if (this.bossBarFg) { this.bossBarFg.destroy(); this.bossBarFg = null; }
    if (this.shock) { this.shock.destroy(); this.shock = null; }

    // ✅ 핵심: 보스 잔존 버그 해결
    if (this.boss) {
      this.boss.destroy();
      this.boss = null;
    }

    if (this.overlay) { this.overlay.destroy(); this.overlay = null; }

    this.time.removeAllEvents();
  }

  buildNormalStage(stage) {
    const pattern = getPatternForStage(stage);
    const layout = buildRoomLayout(pattern);

    layout.walls.forEach(r => this.addWallRect(r.x, r.y, r.w, r.h));

    this.door = this.physics.add.staticSprite(DOOR_POS.x, DOOR_POS.y, K.door);
    this.door.setDepth(5);
    this.door.locked = true;

    this.physics.add.overlap(this.player, this.door, () => {
      if (!this.door.locked) this.nextStage();
    });

    const potCount = potCountForStage(stage);
    layout.potSlots.slice(0, potCount).forEach(pos => this.addPot(pos.x, pos.y));

    const n = enemyCountForStage(stage);
    this.currentEnemySpawns = layout.enemySpawns;

    // ===== Deterministic spawn (SAFE LIST, NO RANDOM) =====
const stageNum = this.registry.get("stage") | 0;
const plan = STAGE_SPAWN_PLAN[stageNum];

const safeSpawns = this.getSafeEnemySpawns(layout);
this.currentEnemySpawns = safeSpawns; // (기존 보정 로직 호환용)

if (plan) {
  const used = new Set();
  const L = safeSpawns.length;

  const pick = (slot) => safeSpawns[((slot % L) + L) % L];

  // ✅ 궁수 고정 스폰
for (let i = 0; i < plan.archers.length; i++) {
  const slot = plan.archers[i];
  let idx = ((slot % L) + L) % L;

  let tries = 0;
  while (used.has(idx) && tries < L) {
    idx = (idx + 1) % L;
    tries++;
  }
  if (used.has(idx)) break;

  used.add(idx);

  const sp = safeSpawns[idx];
  this.spawnArcher(sp.x, sp.y);
}


  // ✅ 기존 적 고정 스폰 (중복이면 다음 슬롯으로 밀기)
for (let i = 0; i < plan.enemies.length; i++) {
  const slot = plan.enemies[i];
  let idx = ((slot % L) + L) % L;

  // ✅ 중복이면 다음 슬롯으로 밀어서 "항상" 채움
  let tries = 0;
  while (used.has(idx) && tries < L) {
    idx = (idx + 1) % L;
    tries++;
  }
  if (used.has(idx)) break; // L=0 같은 비정상 방어

  used.add(idx);

  const sp = safeSpawns[idx];
  this.spawnEnemy(sp.x, sp.y);
  
}

  

} else {
  // 플랜 없는 스테이지(예: 보스)는 기존 로직 유지
  for (let i = 0; i < n; i++) {
    const sp = layout.enemySpawns[i % layout.enemySpawns.length];
    this.spawnEnemy(sp.x, sp.y);
  }
}


    this.updateDoorLock();
  }

  buildBossStage() {
    const outer = [
      { x: W/2, y: 16, w: W, h: 32 },
      { x: W/2, y: H-16, w: W, h: 32 },
      { x: 16, y: H/2, w: 32, h: H },
      { x: W-16, y: H/2, w: 32, h: H },
    ];
    outer.forEach(r => this.addWallRect(r.x, r.y, r.w, r.h));

    this.addWallRect(W/2, H/2, 140, 70);
    this.addWallRect(W/2 - 260, H/2, 70, 170);
    this.addWallRect(W/2 + 260, H/2, 70, 170);

    this.boss = this.physics.add.sprite(W/2, 140, K.enemy).setScale(1.8);


        // ===== BOSS IMAGE PATCH =====
    if (this.boss && this.textures.exists(K.boss)) {
      this.boss.setTexture(K.boss);
      this.boss.setScale(2.25); // ← 보스 크기 (2 ~ 3 취향)
    }
 
    this.boss.setDepth(12);
    this.boss.body.setSize(20, 20, true);
    this.boss.setCollideWorldBounds(true);
    this.boss.hp = BOSS_HP;
    this.boss.phase = 1;
    this.boss.nextDashAt = 0;
    this.boss.nextShockAt = 0;

    this.physics.add.collider(this.boss, this.wallGroup);
    this.physics.add.overlap(this.player, this.boss, () => this.playerHit());

    this.bossBarBg = this.add.rectangle(W/2, 26, 320, 14, 0x111827).setDepth(999);
    this.bossBarFg = this.add.rectangle(W/2 - 160, 26, 320, 14, 0xfbbf24).setOrigin(0,0.5).setDepth(1000);

    // ✅ 보스방 주기적 하트 스폰(랜덤 주기)
    this.bossHeartTimer = this.time.addEvent({
      delay: Phaser.Math.Between(BOSS_HEART_MIN_MS, BOSS_HEART_MAX_MS),
      loop: true,
      callback: () => {
        // 다음 주기도 랜덤으로 갱신
        this.bossHeartTimer.delay = Phaser.Math.Between(BOSS_HEART_MIN_MS, BOSS_HEART_MAX_MS);
        this.spawnBossHeart();
      }
    });

    this.events.emit("hud:update");
  }

  spawnBossHeart() {
    // 체력이 풀이면 스폰 안 함(불필요)
    const hearts = this.registry.get("hearts")|0;
    if (hearts >= MAX_HEARTS) return;

    // 동시에 1개만 유지
    if (this.bossHeart && this.bossHeart.active) return;

    // 랜덤 위치(벽 너무 가까운 곳 피함)
    const x = Phaser.Math.Between(80, W - 80);
    const y = Phaser.Math.Between(120, H - 80);

    const heart = this.physics.add.sprite(x, y, K.heart).setDepth(20);
    heart.kind = "heart";

    // 아이템 안정화
    heart.setCollideWorldBounds(true);
    heart.setBounce(0.2);
    heart.setDrag(900, 900);
    heart.body.setMaxSpeed(80);
    heart.setVelocity(Phaser.Math.Between(-25, 25), Phaser.Math.Between(-40, -20));

    this.itemGroup.add(heart);
    this.bossHeart = heart;

    this.time.delayedCall(BOSS_HEART_DESPAWN_MS, () => {
      if (heart && heart.active) heart.destroy();
      if (this.bossHeart === heart) this.bossHeart = null;
    });
  }

  addWallRect(x,y,w,h) {
    const rect = this.add.rectangle(x,y,w,h,0x1f2937).setDepth(1);
    this.wallGroup.add(rect);
    this.physics.add.existing(rect, true);
  }

  addPot(x,y) {
    const pot = this.add.image(x,y,K.pot).setDepth(6);
    this.potGroup.add(pot);
    this.physics.add.existing(pot, true);
  }

  spawnEnemy(x,y) {
    const e = this.physics.add.sprite(x,y,K.enemy).setDepth(11);

  e.setScale(1.7);                 // ✅ 16x16 → 32x32로 확대
  e.body.setSize(20,20,true);    // 기존 발판정 유지

  e.hp = ENEMY_HP;
  e.state = "IDLE";

  e.setCollideWorldBounds(true);
  e.body.onWorldBounds = true;

  this.enemyGroup.add(e);
  this.physics.add.overlap(this.player, e, () => this.playerHit());

  // (기존 겹침 보정 로직이 있으면 그 아래 그대로 유지)
  if (this.isOverlappingStatics(e)) {
    const spawns = this.currentEnemySpawns || [];
    for (let i=0;i<spawns.length;i++){
      e.setPosition(spawns[i].x, spawns[i].y);
      if (!this.isOverlappingStatics(e)) break;
    }
  }
  return e;
  
  }

  spawnArcher(x, y) {
  const e = this.physics.add.sprite(x, y, K.archer).setDepth(11);

  e.setScale(1.7);
  e.body.setSize(18, 18, true);

  e.kind = "archer";
  e.hp = 1;
  e.nextShotAt = 0;

  e.setCollideWorldBounds(true);
  this.enemyGroup.add(e);

  // ✅ 드롭 없음
  return e;
}


  isOverlappingStatics(sprite) {
    const b = sprite.getBounds();
    let hit = false;
    this.wallGroup.children.iterate((o) => {
      if (!o) return;
      if (Phaser.Geom.Intersects.RectangleToRectangle(b, o.getBounds())) hit = true;
    });
    if (hit) return true;
    this.potGroup.children.iterate((o) => {
      if (!o) return;
      if (Phaser.Geom.Intersects.RectangleToRectangle(b, o.getBounds())) hit = true;
    });
    return hit;
  }

  // ---------- Combat ----------
  tryAttack(pointer) {
    if (this.overlay) return;
    const now = this.time.now;
    if (now < this.attackCooldownUntil) return;

    this.attackCooldownUntil = now + ATTACK_COOLDOWN_MS;

    const dx = pointer.worldX - this.player.x;
    const dy = pointer.worldY - this.player.y;
    const ang = Math.atan2(dy, dx);
    const q = quantize8Direction(ang);

    // slash visual
    const slash = this.add.graphics().setDepth(50);
    slash.lineStyle(6, 0xa7f3d0, 1);
    const r = ATTACK_RANGE;
    const a1 = q - Phaser.Math.DegToRad(ATTACK_ARC_DEG/2);
    const a2 = q + Phaser.Math.DegToRad(ATTACK_ARC_DEG/2);
    slash.beginPath();
    slash.arc(this.player.x, this.player.y, r, a1, a2);
    slash.strokePath();

    this.hitEnemiesInArc(q);
    this.hitPotsInArc(q);
    if ((this.registry.get("stage")|0) === 11) this.hitBossInArc(q);

    this.time.delayedCall(ATTACK_MS, () => slash.destroy());
  }

  hitEnemiesInArc(dirRad) {
    const arc = Phaser.Math.DegToRad(ATTACK_ARC_DEG);
    this.enemyGroup.children.iterate((e) => {
      if (!e || !e.active) return;
      const d = Phaser.Math.Distance.Between(this.player.x,this.player.y,e.x,e.y);
      if (d > ATTACK_RANGE) return;
      const a = Math.atan2(e.y - this.player.y, e.x - this.player.x);
      const diff = Math.abs(angleDiffRad(a, dirRad));
      if (diff <= arc/2) {
        e.hp -= PLAYER_DMG;
        e.setTintFill(0xffffff);
        this.time.delayedCall(60, () => e && e.active && e.clearTint());

        if (e.hp <= 0) {
          e.destroy();
          this.addScore(SCORE_KILL_ENEMY);
          this.updateDoorLock();
        }
      }
    });
  }

  hitPotsInArc(dirRad) {
    const arc = Phaser.Math.DegToRad(ATTACK_ARC_DEG);
    const toBreak = [];
    this.potGroup.children.iterate((p) => {
      if (!p || !p.active) return;
      const d = Phaser.Math.Distance.Between(this.player.x,this.player.y,p.x,p.y);
      if (d > ATTACK_RANGE) return;
      const a = Math.atan2(p.y - this.player.y, p.x - this.player.x);
      const diff = Math.abs(angleDiffRad(a, dirRad));
      if (diff <= arc/2) toBreak.push(p);
    });

    toBreak.forEach((p) => {
      const x = p.x, y = p.y;
      p.destroy();
      this.addScore(SCORE_BREAK_POT);
      this.dropFromPot(x, y);
    });
  }

  hitBossInArc(dirRad) {
    if (!this.boss || !this.boss.active) return;

    const arc = Phaser.Math.DegToRad(ATTACK_ARC_DEG);
    const d = Phaser.Math.Distance.Between(this.player.x,this.player.y,this.boss.x,this.boss.y);

    // ✅ 핵심: 보스는 몸집이 커서 "중심 거리" 판정이 빡빡하면 안 맞는 느낌
    const bossDistanceBonus = 28;
    if (d > ATTACK_RANGE + bossDistanceBonus) return;

    const a = Math.atan2(this.boss.y - this.player.y, this.boss.x - this.player.x);
    const diff = Math.abs(angleDiffRad(a, dirRad));
    if (diff > arc/2) return;

    this.boss.hp -= PLAYER_DMG;
    this.boss.setTintFill(0xffffff);
    this.time.delayedCall(70, () => this.boss && this.boss.active && this.boss.clearTint());

    this.updateBossPhaseAndBar();

    if (this.boss.hp <= 0) {
      // 보스 관련 타이머/하트 정리
      if (this.bossHeartTimer) { this.bossHeartTimer.remove(); this.bossHeartTimer = null; }
      if (this.bossHeart && this.bossHeart.active) { this.bossHeart.destroy(); this.bossHeart = null; }

      this.boss.destroy();
      this.boss = null;

      if (this.shock) { this.shock.destroy(); this.shock = null; }

      this.addScore(SCORE_BOSS);

      const finalScore = this.registry.get("sessionScore")|0;
      this.scene.stop("UIScene");
      this.scene.start("WinScene", { score: finalScore });
    }
  }

  dropFromPot(x,y) {
    const hearts = this.registry.get("hearts")|0;
    const full = hearts >= MAX_HEARTS;

    const r = Math.random();
    let drop = "none";

    // 전시 체감: 항아리에서 "거의 항상" 보상
    if (!full) {
      drop = (r < 0.45) ? "heart" : (r < 0.90) ? "ruby" : "none";
    } else {
      drop = (r < 0.90) ? "ruby" : "none";
    }

    if (drop === "none") return;

    const key = drop === "heart" ? K.heart : K.ruby;
    const item = this.physics.add.sprite(x, y, key).setDepth(20);
    item.kind = drop;

    // ✅ 아이템이 날아가 사라지지 않게 안정화
    item.setCollideWorldBounds(true);
    item.setBounce(0.35);
    item.setDrag(700, 700);
    item.body.setMaxSpeed(120);
    item.setVelocity(Phaser.Math.Between(-35,35), Phaser.Math.Between(-80,-45));

    this.itemGroup.add(item);

    this.time.delayedCall(ITEM_LIFETIME_MS, () => item && item.destroy());
  }

  pickItem(item) {
    if (!item || !item.active) return;

    if (item.kind === "ruby") {
      this.addScore(SCORE_RUBY);
    } else if (item.kind === "heart") {
      const hearts = this.registry.get("hearts")|0;
      this.registry.set("hearts", Math.min(MAX_HEARTS, hearts + 1));
      this.events.emit("hud:update");
    }

    // 보스 하트였다면 참조 제거
    if (this.bossHeart === item) this.bossHeart = null;

    item.destroy();
  }

  addScore(delta) {
    const cur = this.registry.get("sessionScore")|0;
    const next = Math.max(0, (cur + delta)|0);
    this.registry.set("sessionScore", next);
    this.events.emit("hud:update");
  }

  // ---------- Progression ----------
  updateDoorLock() {
    if ((this.registry.get("stage")|0) === 11) return;
    if (!this.door) return;

    const alive = this.enemyGroup.countActive(true);
    this.door.locked = alive > 0;

    this.door.setTint(this.door.locked ? 0x0b1020 : 0xffffff);
  }

  nextStage() {
    const stage = this.registry.get("stage")|0;
    const next = stage + 1;
    if (next <= 11) this.loadStage(next);
  }

  // ---------- Player damage / Game Over ----------
  playerHit() {
    if (this.overlay) return;
    const now = this.time.now;
    if (now < this.invulnUntil) return;

    this.invulnUntil = now + PLAYER_INVULN_MS;

    let hearts = this.registry.get("hearts")|0;
    hearts -= 1;
    this.registry.set("hearts", hearts);
    this.events.emit("hud:update");

    this.player.setAlpha(0.35);
    this.time.delayedCall(160, () => this.player && this.player.setAlpha(1));

    if (hearts <= 0) this.onGameOver();
  }

  onGameOver() {
    const cur = this.registry.get("sessionScore")|0;
    const next = Math.max(0, cur - GAMEOVER_PENALTY);
    this.registry.set("sessionScore", next);
    this.events.emit("hud:update");

    const bg = this.add.rectangle(W/2, H/2, W, H, 0x000000, 0.65).setDepth(2000);
    const txt = this.add.text(W/2, H/2 - 30, `GAME OVER\nPENALTY -${GAMEOVER_PENALTY}\nCLICK TO RETRY`, {
      fontSize: "42px", color: "#f87171", align: "center", fontStyle: "bold"
    }).setOrigin(0.5).setDepth(2001);

    this.overlay = this.add.container(0,0,[bg,txt]).setDepth(2000);

    this.input.once("pointerdown", () => {
      const stage = this.registry.get("stage")|0;
      this.loadStage(stage);
    });
  }

  // ---------- Boss behavior ----------
  updateBossPhaseAndBar() {
    if (!this.boss || !this.boss.active) return;

    const hp = Math.max(0, this.boss.hp);
    const ratio = clamp01(hp / BOSS_HP);
    this.bossBarFg.width = 320 * ratio;

    let phase = 1;
    if (hp <= BOSS_PHASE2) phase = 3;
    else if (hp <= BOSS_PHASE1) phase = 2;
    else phase = 1;
    this.boss.phase = phase;

    const color = phase === 1 ? 0xfbbf24 : phase === 2 ? 0xfb7185 : 0xef4444;
    this.bossBarFg.fillColor = color;
  }

  // ---------- Update loop ----------
  update(time, dt) {
    if (this.overlay) {
      this.player.setVelocity(0,0);
      return;
    }

    // player movement (4-dir only)
    let vx = 0, vy = 0;
    const up = this.cursors.up.isDown || this.keys.W.isDown;
    const down = this.cursors.down.isDown || this.keys.S.isDown;
    const left = this.cursors.left.isDown || this.keys.A.isDown;
    const right = this.cursors.right.isDown || this.keys.D.isDown;

    if (left) vx = -PLAYER_SPEED;
    else if (right) vx = PLAYER_SPEED;

    if (up) vy = -PLAYER_SPEED;
    else if (down) vy = PLAYER_SPEED;

    // 대각선 방지(수평 우선)
    if (vx !== 0 && vy !== 0) vy = 0;

    this.player.setVelocity(vx, vy);
        // === 방향에 따른 플레이어 이미지 변경 (오류 0 보장) ===
    const tx = this.textures;
    let nextKey = null;

    // 너 코드에서 이미 계산한 vx, vy 기준 (가장 안전)
    if (vx < 0)       nextKey = "player_left";
    else if (vx > 0)  nextKey = "player_right";
    else if (vy < 0)  nextKey = "player_up";
    else if (vy > 0)  nextKey = "player_down";

    // 멈추면 마지막 방향 유지
    if (!nextKey) nextKey = `player_${this.lastDir}`;

    // 텍스처가 있을 때만 변경 -> 파일/로드 문제 있어도 절대 오류 안 남
    if (tx.exists(nextKey)) {
      if (nextKey === "player_left")  this.lastDir = "left";
      if (nextKey === "player_right") this.lastDir = "right";
      if (nextKey === "player_up")    this.lastDir = "up";
      if (nextKey === "player_down")  this.lastDir = "down";

      if (this.player.texture.key !== nextKey) {
        this.player.setTexture(nextKey);
      }
    }


    this.updateEnemies(time);

    if ((this.registry.get("stage")|0) === 11 && this.boss && this.boss.active) {
      this.updateBoss(time);
      this.updateBossPhaseAndBar();
    }
  }

  updateEnemies(time) {
    const player = this.player;

    this.enemyGroup.children.iterate((e) => {
      if (!e || !e.active) return;

      // ✅ Archer (도망 제거 버전)
      if (e.kind === "archer") {
        const dist = Phaser.Math.Distance.Between(player.x, player.y, e.x, e.y);

        // 어그로 범위 밖이면 정지
        if (dist > ARCHER_AGGRO_R) {
          e.setVelocity(0, 0);
          return;
        }

        // ✅ 도망 제거: 가까우면/적당하면 정지, 멀면 접근
        if (dist > ARCHER_KEEP_MAX) {
          const ang = Phaser.Math.Angle.Between(e.x, e.y, player.x, player.y);
          e.setVelocity(Math.cos(ang) * ARCHER_SPEED, Math.sin(ang) * ARCHER_SPEED);
        } else {
          e.setVelocity(0, 0);
        }

        // 공격: 플레이어 방향 조준 발사
        if (dist <= ARCHER_ATTACK_R && time >= (e.nextShotAt | 0)) {
          e.nextShotAt = time + ARCHER_SHOT_CD_MS;

          const ang = Phaser.Math.Angle.Between(e.x, e.y, player.x, player.y);
          const b = this.enemyProjectiles.create(e.x, e.y, ARCHER_BULLET_KEY);

          b.setDepth(12);
          b.setCircle(4);
          b.body.setVelocity(
            Math.cos(ang) * ARCHER_BULLET_SPEED,
            Math.sin(ang) * ARCHER_BULLET_SPEED
          );
          b.dieAt = time + ARCHER_BULLET_LIFE;
        }

        return;
      }

      // ✅ 기존 적(v1.5) 로직 유지
      const dist = Phaser.Math.Distance.Between(player.x, player.y, e.x, e.y);

      if (e.state === "IDLE") {
        e.setVelocity(0, 0);
        if (dist <= ENEMY_DETECT_R) e.state = "CHASE";
      } else {
        if (dist >= ENEMY_LEASH_R) {
          e.state = "IDLE";
          e.setVelocity(0, 0);
        } else {
          const ang = Phaser.Math.Angle.Between(e.x, e.y, player.x, player.y);
          e.setVelocity(Math.cos(ang) * ENEMY_SPEED, Math.sin(ang) * ENEMY_SPEED);
        }
      }
    });

    // ✅ 탄 수명 자동 정리
    if (this.enemyProjectiles) {
      this.enemyProjectiles.children.iterate((b) => {
        if (!b || !b.active) return;
        if ((b.dieAt | 0) && time >= b.dieAt) b.destroy();
      });
    }

    this.updateDoorLock();
  }


  updateBoss(time) {
    const b = this.boss;
    const p = this.player;
    if (!b || !b.active) return;

    const phase = b.phase || 1;
    const chaseSpeed    = phase === 1 ? 70  : phase === 2 ? 95  : 120;
    // ✅ 페이즈가 올라갈수록: 범위는 넓어지지만(위험↑), 주기는 느려짐(스트레스↓)
    const dashCooldown  = phase === 1 ? 1900 : phase === 2 ? 2300 : 2800; // 더 느리게
    const shockCooldown = phase === 1 ? 2600 : phase === 2 ? 3200 : 3800; // 더 느리게
    const shockRadius   = phase === 1 ? 80   : phase === 2 ? 115  : 145;  // 범위는 확실히 넓게

    // 기본 추적
    const ang = Phaser.Math.Angle.Between(b.x, b.y, p.x, p.y);
    b.setVelocity(Math.cos(ang) * chaseSpeed, Math.sin(ang) * chaseSpeed);

    // dash
    if (time >= b.nextDashAt) {
      b.nextDashAt = time + dashCooldown;
      const dAng = Phaser.Math.Angle.Between(b.x, b.y, p.x, p.y);
      b.setVelocity(Math.cos(dAng) * (chaseSpeed + 220), Math.sin(dAng) * (chaseSpeed + 220));
      this.time.delayedCall(180, () => {
        if (!b.active) return;
        const ang2 = Phaser.Math.Angle.Between(b.x, b.y, p.x, p.y);
        b.setVelocity(Math.cos(ang2) * chaseSpeed, Math.sin(ang2) * chaseSpeed);
      });
    }

    // shockwave
    if (time >= b.nextShockAt) {
      b.nextShockAt = time + shockCooldown;

      if (this.shock) { this.shock.destroy(); this.shock = null; }
      const g = this.add.graphics().setDepth(30);
      g.lineStyle(4, 0xfb7185, 1);
      g.strokeCircle(b.x, b.y, shockRadius);
      this.shock = g;

      const hit = () => {
        const d = Phaser.Math.Distance.Between(p.x,p.y,b.x,b.y);
        if (d <= shockRadius) this.playerHit();
      };

      hit();
      this.time.delayedCall(150, hit);

      this.time.delayedCall(280, () => {
        if (this.shock) { this.shock.destroy(); this.shock = null; }
      });
    }
  }
}

// ======================================================
// Game Config
// ======================================================
const config = {
  type: Phaser.AUTO,
  parent: "game",
  width: W,
  height: H,
  backgroundColor: "#0b1020",
  pixelArt: true,
  physics: {
    default: "arcade",
    arcade: {
      gravity: { y: 0 },
      debug: false,
    }
  },
  scene: [BootScene, TitleScene, RankingScene, GameScene, UIScene, WinScene],
};

new Phaser.Game(config);
