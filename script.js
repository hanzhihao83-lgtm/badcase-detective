'use strict';

/* ── roundRect 兼容补丁 ──────────────────────────────────── */
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    this.beginPath();
    this.moveTo(x + r, y);
    this.lineTo(x + w - r, y);
    this.quadraticCurveTo(x + w, y, x + w, y + r);
    this.lineTo(x + w, y + h - r);
    this.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    this.lineTo(x + r, y + h);
    this.quadraticCurveTo(x, y + h, x, y + h - r);
    this.lineTo(x, y + r);
    this.quadraticCurveTo(x, y, x + r, y);
    this.closePath();
    return this;
  };
}

/* ═══════════════════════════════════════════════════════════
   评分常量  ← 修改此处调整分值
   ═══════════════════════════════════════════════════════════ */
const SCORE = {
  HIT_ZONE:       10,
  CORRECT_TYPE:   10,
  MISS_CLICK:     -5,
  WRONG_TYPE:     -3,
  HINT_COST:      -15,
  PERFECT_BONUS:  20,   // 零误判清版奖励
  SPEED_BONUS_PER_SEC: 1, // 剩余每秒奖励
};

/* 难度配置 */
const DIFFICULTY_CONFIG = {
  easy:   { timeScale: 1.5, penaltyScale: 0.5, maxHints: 3, label: '时间 ×1.5 · 惩罚减半 · 提示 ×3' },
  normal: { timeScale: 1.0, penaltyScale: 1.0, maxHints: 2, label: '时间 ×1.0 · 标准惩罚 · 提示 ×2' },
  hard:   { timeScale: 0.7, penaltyScale: 1.5, maxHints: 0, label: '时间 ×0.7 · 惩罚 ×1.5 · 无提示' },
};

let currentDifficulty = 'normal';

/* ═══════════════════════════════════════════════════════════
   本地存档（localStorage）
   key 格式：badcase_l{levelId}_{difficulty}  →  { score, rating, date }
   ═══════════════════════════════════════════════════════════ */
function getProgress() {
  try { return JSON.parse(localStorage.getItem('badcase_progress') || '{}'); }
  catch { return {}; }
}
function saveProgress(levelId, score, rating) {
  const p   = getProgress();
  const key = `l${levelId}_${currentDifficulty}`;
  if (!p[key] || p[key].score < score) {
    p[key] = { score, rating, diff: currentDifficulty, date: new Date().toLocaleDateString('zh-CN') };
    try { localStorage.setItem('badcase_progress', JSON.stringify(p)); } catch {}
  }
}
function getBestRecord(levelId) {
  const p = getProgress();
  return p[`l${levelId}_${currentDifficulty}`] || null;
}

/* ═══════════════════════════════════════════════════════════
   Badcase 类型定义（13种）
   ═══════════════════════════════════════════════════════════ */
/* 5 个专业评测维度（与 AIGC 质检标准对齐）
   ① 人体解剖  ② 空间物理  ③ 材质渲染  ④ 语义内容  ⑤ 运动时序 */
const BADCASE_TYPES = [
  // ── 人体解剖：人/动物身体结构合理性 ─────────────
  { id: 'fingers',     label: '多手指',    icon: '✋', dim: '人体解剖',
    desc: '手部出现 6 根或以上手指，或手指形态严重变形' },
  { id: 'face',        label: '人脸崩坏',  icon: '👤', dim: '人体解剖',
    desc: '五官位置错位、出现幽灵重影，或左右眼/鼻/口严重不对称' },
  { id: 'deform',      label: '主体变形',  icon: '⚠',  dim: '人体解剖',
    desc: '人/动物/物体整体比例失调，如头部异常缩小或肢体异常拉长' },
  { id: 'bodymerge',   label: '肢体融合',  icon: '🔗', dim: '人体解剖',
    desc: '两个主体的肢体在接触处边界消失，融合为一个不可分割的连续体' },
  // ── 空间物理：三维空间与物理规律合理性 ──────────
  { id: 'clip',        label: '物体穿模',  icon: '◈',  dim: '空间物理',
    desc: '两个固体物体发生不合理的空间穿插，违反刚体不可入原则' },
  { id: 'perspective', label: '透视畸变',  icon: '⬡',  dim: '空间物理',
    desc: '场景中平行线/建筑边缘不收敛至统一消失点，透视基准矛盾' },
  { id: 'lighting',    label: '光影错误',  icon: '☀',  dim: '空间物理',
    desc: '物体投影方向与光源位置矛盾，或阴影与环境光照方向不一致' },
  // ── 材质渲染：材质细节与色彩生成质量 ────────────
  { id: 'texture',     label: '纹理重复',  icon: '⬛', dim: '材质渲染',
    desc: '大面积材质区域出现明显的复制粘贴纹理块，缺乏随机性与多样性' },
  { id: 'colorbleed',  label: '色彩溢出',  icon: '🎨', dim: '材质渲染',
    desc: '某物体颜色向周围渗透晕染，污染相邻区域形成不自然色晕' },
  // ── 语义内容：文字与场景语义一致性 ──────────────
  { id: 'text',        label: '文字乱码',  icon: '🔤', dim: '语义内容',
    desc: '画面中文字混入无意义 Unicode 符号，字形错误或完全不可读' },
  { id: 'semantic',    label: '语义不一致',icon: '🧠', dim: '语义内容',
    desc: '画面元素与场景主题语义矛盾，或出现违背常识的无关联物体' },
  // ── 运动时序：视频帧间连贯性（视频评测专用）──────
  { id: 'motion',      label: '动作不自然',icon: '⚡', dim: '运动时序',
    desc: '关节角度超出人体运动极限，或动作轨迹违反运动学规律' },
  { id: 'cut',         label: '镜头不连续',icon: '🎬', dim: '运动时序',
    desc: '相邻帧间背景/光照/场景发生无过渡突变，镜头切换完全不连贯' },
];

/* ═══════════════════════════════════════════════════════════
   关卡数据（9关）
   x, y = 百分比坐标；r = 命中半径（百分比）
   ═══════════════════════════════════════════════════════════ */
const LEVELS = [
  /* ── 第 1 关 ─────────────────────────────────────── */
  {
    id: 1, title: '人像生成异常', type: '图像评测',
    description: '一张 AI 生成的商务人物海报，手部和面部存在细节错误。',
    timeLimit: 90, drawKey: 'level1',
    badcases: [
      { id: 'bc1_hand',     x: 72, y: 66, r: 9, type: '多手指',
        description: '右手出现 6 根手指，结构不符合真实人体。',
        suggestion: '建议加强手部结构约束和人体关键点一致性训练。' },
      { id: 'bc1_face',     x: 53, y: 19, r: 9, type: '人脸崩坏',
        description: '右眼位置偏高，出现幽灵眼重影，面部对称性严重不足。',
        suggestion: '引入人脸对称性约束损失和面部关键点对齐监督。' },
      { id: 'bc1_shoulder', x: 33, y: 35, r: 9, type: '主体变形',
        description: '左肩明显大于右肩，身体比例失调。',
        suggestion: '加强人体姿态估计，引入骨骼对称性约束。' },
    ],
  },
  /* ── 第 2 关 ─────────────────────────────────────── */
  {
    id: 2, title: '电商广告图异常', type: '图像评测',
    description: '一张 AI 生成的电商产品宣传图，文字、物体关系和语义存在异常。',
    timeLimit: 75, drawKey: 'level2',
    badcases: [
      { id: 'bc2_text',     x: 52, y: 21, r: 9, type: '文字乱码',
        description: '产品标签文字出现乱码，包含无意义符号混杂。',
        suggestion: '专项优化文字生成模块，引入字符识别损失函数。' },
      { id: 'bc2_clip',     x: 30, y: 65, r: 9, type: '物体穿模',
        description: '咖啡杯底部穿透玻璃台面，发生几何穿插。',
        suggestion: '引入物体空间关系约束，加强深度估计精度。' },
      { id: 'bc2_semantic', x: 80, y: 33, r: 8, type: '语义不一致',
        description: '背景右上角出现漂浮剪刀，与产品展示场景不符。',
        suggestion: '加强语义理解模块，引入场景一致性约束。' },
    ],
  },
  /* ── 第 3 关 ─────────────────────────────────────── */
  {
    id: 3, title: '视频帧连续性异常', type: '视频评测',
    description: '一组 AI 视频帧截图，角色动作和镜头运动存在明显不连续问题。',
    timeLimit: 60, drawKey: 'level3',
    badcases: [
      { id: 'bc3_cut',    x: 50, y: 50, r: 10, type: '镜头不连续',
        description: 'Frame 1→2 背景颜色突变，镜头衔接完全不连续。',
        suggestion: '加强跨帧一致性约束，引入光线和环境匹配损失。' },
      { id: 'bc3_motion', x: 81, y: 67, r: 9,  type: '动作不自然',
        description: 'Frame 2 中右臂弯曲超过人体生理极限。',
        suggestion: '引入人体运动学约束，加强关节角度范围监督。' },
      { id: 'bc3_deform', x: 73, y: 22, r: 9,  type: '主体变形',
        description: 'Frame 2 头部明显缩小，与 Frame 1 比例差异超 30%。',
        suggestion: '加强跨帧主体一致性约束，引入人体比例监督信号。' },
    ],
  },
  /* ── 第 4 关 ─────────────────────────────────────── */
  {
    id: 4, title: '建筑效果图异常', type: '图像评测',
    description: '一张 AI 生成的未来主义建筑效果图，光影、纹理和透视关系存在缺陷。',
    timeLimit: 80, drawKey: 'level4',
    badcases: [
      { id: 'bc4_light', x: 24, y: 70, r: 10, type: '光影错误',
        description: '太阳光源位于画面左侧，但建筑阴影也投向左侧，方向完全相反。',
        suggestion: '建议在光照模型中引入物理一致性约束，确保阴影方向与光源位置匹配。' },
      { id: 'bc4_tex',   x: 48, y: 42, r: 11, type: '纹理重复',
        description: '建筑玻璃幕墙出现明显的瓷砖式纹理复制，同一反射图案重复出现 4 次。',
        suggestion: '建议引入纹理多样性损失，提升大面积材质生成的随机性和真实感。' },
      { id: 'bc4_persp', x: 76, y: 66, r: 8, type: '透视畸变',
        description: '建筑右侧立面的竖向线条向外扩散，违反了单点透视收敛规律。',
        suggestion: '建议加强几何约束模块，引入透视线收敛监督损失。' },
    ],
  },
  /* ── 第 5 关 ─────────────────────────────────────── */
  {
    id: 5, title: '动物写真异常', type: '图像评测',
    description: '一张 AI 生成的豹子自然写真，主体细节和环境融合存在多处缺陷。',
    timeLimit: 75, drawKey: 'level5',
    badcases: [
      { id: 'bc5_merge', x: 32, y: 74, r: 9, type: '肢体融合',
        description: '左后腿与草地背景边界消失，肢体融入背景无法区分。',
        suggestion: '建议加强前景/背景分离约束，引入轮廓清晰度损失。' },
      { id: 'bc5_tex',   x: 56, y: 55, r: 9, type: '纹理重复',
        description: '豹身中部出现一块与其他区域完全相同的斑纹补丁，明显为复制粘贴。',
        suggestion: '建议引入局部纹理多样性监督，避免大范围纹理区域出现重复块。' },
      { id: 'bc5_deform',x: 20, y: 59, r: 9, type: '主体变形',
        description: '尾巴根部异常粗大，约为正常比例的 3 倍，严重失真。',
        suggestion: '建议引入动物解剖学先验约束，加强躯干与附肢比例监督。' },
      { id: 'bc5_light', x: 62, y: 77, r: 9, type: '光影错误',
        description: '林间光斑暗示光线从右上方透射，但猫科身体的阴影却指向右侧。',
        suggestion: '建议在训练数据中增加光照一致性标注，引入阴影方向预测辅助任务。' },
    ],
  },
  /* ── 第 6 关 ─────────────────────────────────────── */
  {
    id: 6, title: '多人合影异常', type: '图像评测',
    description: '一张 AI 生成的两人合影，人物面部特征、肢体边界和场景一致性存在异常。',
    timeLimit: 70, drawKey: 'level6',
    badcases: [
      { id: 'bc6_face',    x: 67, y: 21, r: 9, type: '人脸崩坏',
        description: '右侧人物右眼明显偏低，嘴角出现幽灵重影，面部特征错位。',
        suggestion: '引入人脸关键点对齐损失，加强多人场景中的独立人脸生成约束。' },
      { id: 'bc6_merge',   x: 50, y: 53, r: 9, type: '肢体融合',
        description: '两人相邻的手臂在接触区域融合为一个连续体，边界完全消失。',
        suggestion: '加强多主体实例分割约束，引入个体边界清晰度损失。' },
      { id: 'bc6_semantic',x: 67, y: 81, r: 8, type: '语义不一致',
        description: '右侧人物双脚悬空约 15px，与地面无接触，且无投影，违反物理常识。',
        suggestion: '引入主体接地约束，确保生成人物与场景地面的接触关系正确。' },
    ],
  },
  /* ── 第 7 关 ─────────────────────────────────────── */
  {
    id: 7, title: 'AI 海报排版异常', type: '图像评测',
    description: '一张 AI 生成的科技产品海报，文字、色彩和空间逻辑存在多处问题。',
    timeLimit: 65, drawKey: 'level7',
    badcases: [
      { id: 'bc7_text',  x: 73, y: 15, r: 10, type: '文字乱码',
        description: '主标题文字中混入了无意义的 Unicode 符号，无法正常阅读。',
        suggestion: '专项优化文字排版生成，引入文字可读性损失和字符完整性约束。' },
      { id: 'bc7_color', x: 56, y: 50, r: 10, type: '色彩溢出',
        description: '左侧蓝色产品图的颜色渗透到右侧白色背景区域，形成色晕。',
        suggestion: '加强色彩区域边界约束，引入颜色分割清晰度损失。' },
      { id: 'bc7_persp', x: 73, y: 78, r: 9, type: '透视畸变',
        description: '底部产品展台的透视角度与主体产品不匹配，两者透视基准完全不同。',
        suggestion: '在场景合成时引入统一透视约束，确保各元素共享同一消失点。' },
      { id: 'bc7_sem',   x: 85, y: 35, r: 8, type: '语义不一致',
        description: '海报右上角出现一只无来由的手表，与科技产品发布主题不相关。',
        suggestion: '加强图文语义对齐模块，过滤与提示词语义不符的生成元素。' },
    ],
  },
  /* ── 第 8 关 ─────────────────────────────────────── */
  {
    id: 8, title: '室内场景生成异常', type: '图像评测',
    description: '一张 AI 生成的现代客厅效果图，光照、材质和物体空间关系存在缺陷。',
    timeLimit: 70, drawKey: 'level8',
    badcases: [
      { id: 'bc8_light', x: 36, y: 66, r: 10, type: '光影错误',
        description: '窗户光源在左侧，但沙发投影却向左延伸，阴影方向与光源完全矛盾。',
        suggestion: '引入物理光照渲染先验，使用 IBL 一致性约束优化室内光影生成。' },
      { id: 'bc8_clip',  x: 77, y: 72, r: 9, type: '物体穿模',
        description: '茶几腿部穿透地毯表面，木腿在地毯内部仍清晰可见。',
        suggestion: '加强深度排序约束，确保物体与承载面之间的遮挡关系正确。' },
      { id: 'bc8_color', x: 28, y: 52, r: 10, type: '色彩溢出',
        description: '橙色抱枕的颜色向四周晕染，污染了周围的灰色沙发区域。',
        suggestion: '引入局部颜色边界损失，加强相邻物体颜色区域的隔离约束。' },
    ],
  },
  /* ── 第 9 关 ─────────────────────────────────────── */
  {
    id: 9, title: '舞蹈视频帧异常', type: '视频评测',
    description: '一组 AI 生成的舞蹈视频帧，包含多种跨帧一致性和动作生成缺陷。',
    timeLimit: 55, drawKey: 'level9',
    badcases: [
      { id: 'bc9_cut',    x: 50, y: 50, r: 10, type: '镜头不连续',
        description: '帧间舞台背景从紫色渐变突变为绿色，镜头切换毫无过渡。',
        suggestion: '引入跨帧背景一致性损失，限制相邻帧背景颜色的变化幅度。' },
      { id: 'bc9_motion', x: 68, y: 60, r: 9,  type: '动作不自然',
        description: 'Frame 2 中舞者左臂与上半身同时向同侧扭转，违反人体扭转极限。',
        suggestion: '引入人体扭转角度约束，加强关节联动运动学监督。' },
      { id: 'bc9_color',  x: 73, y: 42, r: 10, type: '色彩溢出',
        description: '舞者服装的金色在 Frame 2 中向周围空间大面积渗透扩散。',
        suggestion: '引入跨帧颜色一致性约束，限制主体服装颜色在时序上的溢出。' },
      { id: 'bc9_deform', x: 75, y: 88, r: 9,  type: '主体变形',
        description: 'Frame 2 中舞者右脚异常拉长，脚部长度约为正常比例的 2 倍。',
        suggestion: '引入人体骨骼长度一致性约束，确保跨帧肢体比例稳定。' },
    ],
  },
];

/* ═══════════════════════════════════════════════════════════
   游戏状态
   ═══════════════════════════════════════════════════════════ */
let gameState = {
  currentLevel:   null,
  score:          0,
  foundIds:       new Set(),
  pendingBadcase: null,
  misclickCount:  0,
  wrongTypeCount: 0,
  timerInterval:  null,
  timeLeft:       0,
  finished:       false,
  combo:          0,
  maxCombo:       0,
  hintsLeft:      2,
  bonusPoints:    0,
};

/* ═══════════════════════════════════════════════════════════
   音效接口（替换方式：将文件放入 assets/audio/ 并填写路径）
   ═══════════════════════════════════════════════════════════ */
const AUDIO = {
  /* click:   'assets/audio/click.mp3',
     correct: 'assets/audio/correct.mp3',
     wrong:   'assets/audio/wrong.mp3',
     warning: 'assets/audio/warning.mp3',
     finish:  'assets/audio/finish.mp3',  */
};
function playSound(name) {
  if (AUDIO[name]) {
    const a = new Audio(AUDIO[name]);
    a.volume = 0.5;
    a.play().catch(() => {});
  }
}

/* ═══════════════════════════════════════════════════════════
   难度设置
   ═══════════════════════════════════════════════════════════ */
function setDifficulty(diff) {
  currentDifficulty = diff;
  document.querySelectorAll('.diff-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.diff === diff);
  });
  document.getElementById('diff-desc').textContent = DIFFICULTY_CONFIG[diff].label;
}

/* ═══════════════════════════════════════════════════════════
   页面导航
   ═══════════════════════════════════════════════════════════ */
function navigateTo(pageId) {
  const overlay = document.getElementById('transition-overlay');
  overlay.classList.add('fading');
  setTimeout(() => {
    document.querySelectorAll('.page').forEach(p => {
      p.style.display = 'none';
      p.classList.remove('active');
    });
    const target = document.getElementById(pageId);
    target.style.display = 'flex';
    target.classList.add('active');
    overlay.classList.remove('fading');
    if (pageId === 'page-levels') renderLevelSelect();
  }, 220);
}

/* ═══════════════════════════════════════════════════════════
   关卡选择页渲染
   ═══════════════════════════════════════════════════════════ */
function renderLevelSelect() {
  const grid = document.getElementById('levels-grid');
  grid.innerHTML = '';
  LEVELS.forEach((level, idx) => {
    const card = document.createElement('div');
    card.className = 'level-card';
    card.setAttribute('role', 'listitem');
    card.style.animationDelay = `${idx * 0.06}s`;
    card.onclick = () => startLevel(level.id);

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 400; thumbCanvas.height = 225;

    const bcCount  = level.badcases.length;
    const diffCfg  = DIFFICULTY_CONFIG[currentDifficulty];
    const adjTime  = Math.round(level.timeLimit * diffCfg.timeScale);
    const diffMark = currentDifficulty === 'hard' ? '🔴' : currentDifficulty === 'easy' ? '🟢' : '🔵';
    const best     = getBestRecord(level.id);
    const ratingColorMap = { S: 'neon-yellow', A: 'neon-green', B: 'neon-blue', C: 'neon-red' };
    const bestHTML = best
      ? `<div class="level-best-badge rating-color-${best.rating}">
           <span class="best-rating">${best.rating}</span>
           <span class="best-score">${best.score} pts</span>
         </div>`
      : '';
    const completedMark = best ? '<div class="level-completed-mark">✓</div>' : '';

    card.innerHTML = `
      <div class="level-card-thumb" id="tw-${level.id}">
        <div class="level-card-overlay"></div>
        <span class="level-num-badge">LEVEL ${String(level.id).padStart(2,'0')}</span>
        ${completedMark}
      </div>
      <div class="level-card-body">
        <div class="level-card-type-row">
          <span class="level-card-type">${level.type.toUpperCase()}</span>
          ${bestHTML}
        </div>
        <div class="level-card-title">${level.title}</div>
        <div class="level-card-desc">${level.description}</div>
        <div class="level-card-meta">
          <span class="level-meta-item"><span class="level-meta-icon">⏱</span> ${adjTime}s</span>
          <span class="level-meta-item"><span class="level-meta-icon">◈</span> ${bcCount} Badcase</span>
          <span class="level-meta-item">${diffMark} ${currentDifficulty === 'hard' ? '困难' : currentDifficulty === 'easy' ? '简单' : '标准'}</span>
        </div>
      </div>`;

    const tw = card.querySelector(`#tw-${level.id}`);
    tw.insertBefore(thumbCanvas, tw.firstChild);
    const tctx = thumbCanvas.getContext('2d');
    _callDrawer(level.drawKey, tctx, 400, 225, true);
    grid.appendChild(card);
  });
}

/* ═══════════════════════════════════════════════════════════
   开始关卡
   ═══════════════════════════════════════════════════════════ */
function startLevel(levelId) {
  const level   = LEVELS.find(l => l.id === levelId);
  if (!level) return;
  const diffCfg = DIFFICULTY_CONFIG[currentDifficulty];

  gameState = {
    currentLevel:   level,
    score:          0,
    foundIds:       new Set(),
    pendingBadcase: null,
    misclickCount:  0,
    wrongTypeCount: 0,
    timerInterval:  null,
    timeLeft:       Math.round(level.timeLimit * diffCfg.timeScale),
    finished:       false,
    combo:          0,
    maxCombo:       0,
    hintsLeft:      diffCfg.maxHints,
    bonusPoints:    0,
  };

  document.getElementById('hud-level-num').textContent   = String(level.id).padStart(2,'0');
  document.getElementById('hud-level-title').textContent = level.title;
  document.getElementById('hud-level-type').textContent  = level.type;
  document.getElementById('total-count').textContent     = level.badcases.length;

  // 难度分层任务简报
  const bcCount = level.badcases.length;
  const briefByDiff = {
    easy: level.description,
    normal: `${level.type} · 画面中共有 ${bcCount} 处 AI 生成缺陷，请仔细观察并完成归因分析。`,
    hard:   `[ 高级评测 ] 发现并归因画面中全部 AI 生成缺陷。`,
  };
  document.getElementById('task-brief').textContent = briefByDiff[currentDifficulty];
  updateScoreDisplay(0);
  updateComboDisplay(0);
  updateProgress();
  buildTypeRefGrid();
  updateHintBtn();

  document.getElementById('markers-layer').innerHTML = '';
  document.getElementById('detection-log').innerHTML  = '<div class="log-empty">// 等待侦测...</div>';

  const canvas = document.getElementById('game-canvas');
  const ctx    = canvas.getContext('2d');
  _callDrawer(level.drawKey, ctx, canvas.width, canvas.height, false);

  navigateTo('page-game');
  setTimeout(() => startTimer(), 280);
}

/* 区域方位辅助 */
function getZoneHint(x, y) {
  const h = x < 33 ? '左' : x > 67 ? '右' : '中';
  const v = y < 33 ? '上' : y > 67 ? '下' : '中';
  if (h === '中' && v === '中') return '画面中央';
  if (v === '中') return h + '侧中部';
  if (h === '中') return '上方中部'.replace('上方', v === '上' ? '上方' : '下方');
  return h + v + '方';
}

function buildTypeRefGrid() {
  const level       = gameState.currentLevel;
  const levelTypes  = level.badcases.map(bc => bc.type);
  const refBlock    = document.getElementById('badcase-ref-block');
  const hintBlock   = document.getElementById('easy-hint-block');
  const grid        = document.getElementById('type-ref-grid');
  grid.innerHTML = '';

  /* ── 困难模式：完全隐藏参考和提示 ─────────────── */
  if (currentDifficulty === 'hard') {
    refBlock.style.display  = 'none';
    hintBlock.style.display = 'none';
    return;
  }
  refBlock.style.display = '';

  /* ── 简单模式：只显示本关包含的类型 + 区域提示 ── */
  if (currentDifficulty === 'easy') {
    hintBlock.style.display = '';
    const zones = level.badcases.map(bc => getZoneHint(bc.x, bc.y));
    document.getElementById('easy-hint-zones').innerHTML =
      zones.map(z => `<span class="hint-zone-tag">${z}</span>`).join('');

    BADCASE_TYPES.filter(t => levelTypes.includes(t.label)).forEach(t => {
      const el = document.createElement('div');
      el.className      = 'type-ref-item type-ref-highlight';
      el.dataset.typeId = t.id;
      el.innerHTML = `<span class="ref-icon">${t.icon}</span><span class="ref-label">${t.label}</span>`;
      grid.appendChild(el);
    });
    return;
  }

  /* ── 标准模式：显示全部 13 种 + 维度分组标题 ──── */
  hintBlock.style.display = 'none';
  const dims = [...new Set(BADCASE_TYPES.map(t => t.dim))];
  dims.forEach(dim => {
    const header = document.createElement('div');
    header.className   = 'ref-dim-header';
    header.textContent = dim;
    grid.appendChild(header);
    BADCASE_TYPES.filter(t => t.dim === dim).forEach(t => {
      const el = document.createElement('div');
      el.className = 'type-ref-item';
      el.dataset.typeId = t.id;
      el.innerHTML = `<span class="ref-icon">${t.icon}</span><span class="ref-label">${t.label}</span>`;
      grid.appendChild(el);
    });
  });
}

/* ═══════════════════════════════════════════════════════════
   计时器
   ═══════════════════════════════════════════════════════════ */
function startTimer() {
  clearInterval(gameState.timerInterval);
  gameState.timerInterval = setInterval(() => {
    gameState.timeLeft--;
    updateTimerDisplay();
    if (gameState.timeLeft <= 0) {
      clearInterval(gameState.timerInterval);
      if (!gameState.finished) endLevel();
    }
  }, 1000);
  updateTimerDisplay();
}
function stopTimer() { clearInterval(gameState.timerInterval); }

function updateTimerDisplay() {
  const val = document.getElementById('timer-value');
  const bar = document.getElementById('timer-bar');
  const t   = Math.max(0, gameState.timeLeft);
  val.textContent = t;
  const pct = (t / gameState.currentLevel.timeLimit / DIFFICULTY_CONFIG[currentDifficulty].timeScale) * 100;
  bar.style.width = Math.max(0, pct) + '%';
  const warn = t <= 10 && t > 0;
  val.classList.toggle('warn', warn);
  bar.classList.toggle('warn', warn);
  if (warn) playSound('warning');
}

/* ═══════════════════════════════════════════════════════════
   分数 & 连击
   ═══════════════════════════════════════════════════════════ */
function updateScoreDisplay(s) {
  document.getElementById('score-value').textContent = String(Math.max(0, s)).padStart(3, '0');
}

function addScore(delta) {
  gameState.score = Math.max(0, gameState.score + delta);
  updateScoreDisplay(gameState.score);
}

function comboMultiplier() {
  if (gameState.combo >= 3) return 2;
  if (gameState.combo === 2) return 1.5;
  return 1;
}

function incrementCombo() {
  gameState.combo++;
  if (gameState.combo > gameState.maxCombo) gameState.maxCombo = gameState.combo;
  updateComboDisplay(gameState.combo);
}

function resetCombo() {
  gameState.combo = 0;
  updateComboDisplay(0);
}

function updateComboDisplay(n) {
  const el = document.getElementById('combo-value');
  const mult = n >= 3 ? 2 : n === 2 ? 1.5 : 1;
  el.textContent = `×${mult}`;
  el.className   = 'combo-value';
  if (n >= 3) el.classList.add('combo-max');
  else if (n === 2) el.classList.add('combo-3');
  else if (n === 1) el.classList.add('combo-2');
}

/* ═══════════════════════════════════════════════════════════
   进度
   ═══════════════════════════════════════════════════════════ */
function updateProgress() {
  const found = gameState.foundIds.size;
  const total = gameState.currentLevel.badcases.length;
  document.getElementById('found-count').textContent = found;
  document.getElementById('total-count').textContent = total;
  document.getElementById('prog-bar-fill').style.width = (total > 0 ? found / total * 100 : 0) + '%';
  if (found >= total && !gameState.finished) setTimeout(endLevel, 600);
}

/* ═══════════════════════════════════════════════════════════
   提示系统
   ═══════════════════════════════════════════════════════════ */
function updateHintBtn() {
  const btn = document.getElementById('hint-btn');
  const cnt = document.getElementById('hint-count');
  if (!btn) return;
  cnt.textContent = gameState.hintsLeft;
  btn.disabled = gameState.hintsLeft <= 0;
}

function useHint() {
  if (gameState.hintsLeft <= 0 || gameState.finished) return;
  gameState.hintsLeft--;
  addScore(SCORE.HINT_COST);
  updateHintBtn();
  showToast(`💡 提示扫描已激活  ${SCORE.HINT_COST}`, 'warn');

  const canvas    = document.getElementById('game-canvas');
  const container = document.getElementById('canvas-container');
  const rect      = canvas.getBoundingClientRect();
  const cRect     = container.getBoundingClientRect();

  // 显示所有未发现区域的闪烁圆圈
  const hints = [];
  gameState.currentLevel.badcases.forEach(bc => {
    if (gameState.foundIds.has(bc.id)) return;
    const xPx = rect.left - cRect.left + (bc.x / 100) * rect.width;
    const yPx = rect.top  - cRect.top  + (bc.y / 100) * rect.height;
    const ring = document.createElement('div');
    ring.style.cssText = `
      position:absolute; left:${xPx}px; top:${yPx}px;
      width:60px; height:60px; margin:-30px 0 0 -30px;
      border:2px solid #ffcc00; border-radius:50%;
      box-shadow:0 0 16px #ffcc00, inset 0 0 16px rgba(255,204,0,.2);
      animation:comboPulse .6s ease infinite;
      pointer-events:none; z-index:5;
    `;
    document.getElementById('markers-layer').appendChild(ring);
    hints.push(ring);
  });
  setTimeout(() => hints.forEach(r => r.remove()), 2500);
}

/* ═══════════════════════════════════════════════════════════
   Canvas 点击处理
   ═══════════════════════════════════════════════════════════ */
function initCanvasClick() {
  const canvas = document.getElementById('game-canvas');
  const handler = (cx, cy) => {
    if (gameState.finished || !gameState.currentLevel) return;
    const rect   = canvas.getBoundingClientRect();
    const scaleX = canvas.width  / rect.width;
    const scaleY = canvas.height / rect.height;
    const px     = (cx - rect.left) * scaleX;
    const py     = (cy - rect.top)  * scaleY;
    const xPct   = px / canvas.width  * 100;
    const yPct   = py / canvas.height * 100;
    handleCanvasClick(xPct, yPct, cx, cy);
    playSound('click');
  };
  canvas.addEventListener('click', e => handler(e.clientX, e.clientY));
  canvas.addEventListener('touchstart', e => {
    e.preventDefault();
    handler(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: false });
}

function handleCanvasClick(xPct, yPct, clientX, clientY) {
  const level = gameState.currentLevel;
  const hit   = level.badcases.find(bc => {
    if (gameState.foundIds.has(bc.id)) return false;
    const dx = xPct - bc.x, dy = yPct - bc.y;
    return Math.sqrt(dx * dx + dy * dy) <= bc.r;
  });

  const diffCfg = DIFFICULTY_CONFIG[currentDifficulty];

  if (hit) {
    const zoneScore = Math.round(SCORE.HIT_ZONE * comboMultiplier());
    addScore(zoneScore);
    showToast(`✓ 检测到异常区域  +${zoneScore}`, 'ok');
    showModal(hit, xPct, yPct);
  } else {
    gameState.misclickCount++;
    const pen = Math.round(Math.abs(SCORE.MISS_CLICK) * diffCfg.penaltyScale);
    addScore(-pen);
    resetCombo();
    showToast(`✗ 误判区域  -${pen}`, 'err');
    addLogEntry(`误判 (${xPct.toFixed(0)}%, ${yPct.toFixed(0)}%)`, false);
    shakeCanvas();
    playSound('wrong');
    placeMarker(xPct, yPct, 'wrong');
  }
}

function shakeCanvas() {
  const c = document.getElementById('game-canvas');
  c.classList.add('shake');
  setTimeout(() => c.classList.remove('shake'), 400);
}

/* ═══════════════════════════════════════════════════════════
   标记点
   ═══════════════════════════════════════════════════════════ */
function placeMarker(xPct, yPct, type) {
  const layer     = document.getElementById('markers-layer');
  const canvas    = document.getElementById('game-canvas');
  const container = document.getElementById('canvas-container');
  const rect      = canvas.getBoundingClientRect();
  const cRect     = container.getBoundingClientRect();
  const xPx = rect.left - cRect.left + (xPct / 100) * rect.width;
  const yPx = rect.top  - cRect.top  + (yPct / 100) * rect.height;
  const dot = document.createElement('div');
  dot.className = `marker marker-${type}`;
  dot.style.left = xPx + 'px';
  dot.style.top  = yPx + 'px';
  layer.appendChild(dot);
  if (type === 'wrong') setTimeout(() => dot.remove(), 2200);
  return dot;
}

/* ═══════════════════════════════════════════════════════════
   Modal 弹窗
   ═══════════════════════════════════════════════════════════ */
function showModal(badcase, xPct, yPct) {
  gameState.pendingBadcase = badcase;
  const zoneLabel = getZoneHint(xPct, yPct);
  document.getElementById('modal-coord-info').textContent =
    `区域：${zoneLabel}  |  坐标 X: ${xPct.toFixed(1)}%  Y: ${yPct.toFixed(1)}%`;

  const opts = document.getElementById('modal-options');
  opts.innerHTML = '';

  // 简单模式只展示本关出现的类型（降低选项量）
  const levelTypes = gameState.currentLevel.badcases.map(bc => bc.type);
  const typePool   = currentDifficulty === 'easy'
    ? BADCASE_TYPES.filter(t => levelTypes.includes(t.label))
    : BADCASE_TYPES;

  // 标准/困难按维度分组渲染
  if (currentDifficulty !== 'easy') {
    const dims = [...new Set(typePool.map(t => t.dim))];
    dims.forEach(dim => {
      const g = document.createElement('div');
      g.className   = 'modal-dim-group';
      g.innerHTML   = `<div class="modal-dim-label">${dim}</div>`;
      typePool.filter(t => t.dim === dim).forEach(t => {
        const btn = document.createElement('button');
        btn.className = 'modal-type-btn';
        btn.innerHTML = `<span class="mtype-icon">${t.icon}</span>
          <span class="mtype-text">
            <span class="mtype-label">${t.label}</span>
            <span class="mtype-desc">${t.desc}</span>
          </span>`;
        btn.onclick = () => selectType(t.label);
        g.appendChild(btn);
      });
      opts.appendChild(g);
    });
  } else {
    // 简单模式：大按钮 + 完整描述
    typePool.forEach(t => {
      const btn = document.createElement('button');
      btn.className = 'modal-type-btn modal-type-btn-easy';
      btn.innerHTML = `<span class="mtype-icon">${t.icon}</span>
        <span class="mtype-text">
          <span class="mtype-label">${t.label}</span>
          <span class="mtype-desc">${t.desc}</span>
        </span>`;
      btn.onclick = () => selectType(t.label);
      opts.appendChild(btn);
    });
  }

  // 难度标签
  const diffLabels = { easy: '🟢 简单模式', normal: '🔵 标准模式', hard: '🔴 困难模式' };
  document.getElementById('modal-diff-badge').textContent = diffLabels[currentDifficulty];

  document.getElementById('modal-overlay').classList.remove('hidden');
}
function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  gameState.pendingBadcase = null;
}

function selectType(selectedType) {
  const bc        = gameState.pendingBadcase;
  if (!bc) return;
  closeModal();
  const diffCfg = DIFFICULTY_CONFIG[currentDifficulty];

  if (selectedType === bc.type) {
    gameState.foundIds.add(bc.id);
    incrementCombo();
    const typeScore = Math.round(SCORE.CORRECT_TYPE * comboMultiplier());
    addScore(typeScore);
    const msg = gameState.combo >= 2
      ? `✓ 归因正确  +${typeScore}  🔥 COMBO ×${comboMultiplier()}`
      : `✓ 归因正确：${bc.type}  +${typeScore}`;
    showToast(msg, 'ok');
    addLogEntry(`✓ ${bc.type}`, true);
    placeMarker(bc.x, bc.y, 'correct');
    markTypeRefFound(bc.type);
    playSound('correct');
    updateProgress();
  } else {
    gameState.wrongTypeCount++;
    const pen = Math.round(Math.abs(SCORE.WRONG_TYPE) * diffCfg.penaltyScale);
    addScore(-pen);
    resetCombo();
    showToast(`✗ 归因错误  -${pen}（应为：${bc.type}）`, 'err');
    addLogEntry(`✗ 归因错误 → ${selectedType}`, false);
    shakeCanvas();
    playSound('wrong');
  }
}

function markTypeRefFound(type) {
  document.querySelectorAll('.type-ref-item').forEach(el => {
    const label = el.querySelector('.ref-label');
    if ((label ? label.textContent : el.textContent).trim() === type) {
      el.classList.add('found');
    }
  });
}

/* ═══════════════════════════════════════════════════════════
   日志 & Toast
   ═══════════════════════════════════════════════════════════ */
function addLogEntry(text, ok) {
  const log   = document.getElementById('detection-log');
  const empty = log.querySelector('.log-empty');
  if (empty) empty.remove();
  const entry = document.createElement('div');
  entry.className = `log-entry ${ok ? 'log-ok' : 'log-err'}`;
  const now = new Date();
  const ts  = `${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;
  entry.textContent = `[${ts}] ${text}`;
  log.appendChild(entry);
  log.scrollTop = log.scrollHeight;
}

let toastTimer = null;
function showToast(msg, type = 'info') {
  const toast = document.getElementById('toast');
  toast.className = `toast toast-${type}`;
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2200);
}

/* ═══════════════════════════════════════════════════════════
   关卡结束 & 奖励计算
   ═══════════════════════════════════════════════════════════ */
function endLevel() {
  if (gameState.finished) return;
  gameState.finished = true;
  stopTimer();

  const level  = gameState.currentLevel;
  const allFound = gameState.foundIds.size >= level.badcases.length;
  let bonus = 0;

  // 完美奖励：零误判清版
  if (allFound && gameState.misclickCount === 0 && gameState.wrongTypeCount === 0) {
    bonus += SCORE.PERFECT_BONUS;
    showToast(`🏆 完美清版！额外奖励 +${SCORE.PERFECT_BONUS}`, 'ok');
  }
  // 速度奖励：找完且有剩余时间
  if (allFound && gameState.timeLeft > 0) {
    const speedBonus = gameState.timeLeft * SCORE.SPEED_BONUS_PER_SEC;
    bonus += speedBonus;
    if (speedBonus > 0) showToast(`⚡ 速度奖励 +${speedBonus}`, 'ok');
  }

  gameState.bonusPoints = bonus;
  if (bonus > 0) addScore(bonus);

  playSound('finish');

  // 保存最佳成绩
  const finalScore = gameState.score;
  let finalRating = 'C';
  if (finalScore >= 90) finalRating = 'S';
  else if (finalScore >= 75) finalRating = 'A';
  else if (finalScore >= 60) finalRating = 'B';
  saveProgress(level.id, finalScore, finalRating);

  setTimeout(() => showResults(), 1200);
}

function submitLevel() { if (gameState.currentLevel) endLevel(); }
function restartLevel() {
  if (!gameState.currentLevel) return;
  stopTimer(); startLevel(gameState.currentLevel.id);
}
function backToLevels() { stopTimer(); navigateTo('page-levels'); }

/* ═══════════════════════════════════════════════════════════
   结果报告
   ═══════════════════════════════════════════════════════════ */
function showResults() {
  const level    = gameState.currentLevel;
  const found    = gameState.foundIds.size;
  const total    = level.badcases.length;
  const accuracy = total > 0 ? Math.round(found / total * 100) : 0;
  const score    = gameState.score;

  let rating, ratingLabel, ratingClass;
  if (score >= 90)      { rating = 'S'; ratingLabel = 'AI 评测专家'; ratingClass = 'rating-s'; }
  else if (score >= 75) { rating = 'A'; ratingLabel = '高级评测员';  ratingClass = 'rating-a'; }
  else if (score >= 60) { rating = 'B'; ratingLabel = '初级评测员';  ratingClass = 'rating-b'; }
  else                  { rating = 'C'; ratingLabel = '需要复盘';    ratingClass = 'rating-c'; }

  const badge = document.getElementById('rpt-rating-badge');
  badge.textContent = rating;
  badge.className   = `report-rating-badge ${ratingClass}`;
  document.getElementById('rpt-rating-label').textContent = ratingLabel;
  document.getElementById('rpt-level-name').textContent   = level.title;
  document.getElementById('rpt-level-type').textContent   = level.type;
  document.getElementById('rpt-score-val').textContent    = score;
  document.getElementById('rpt-correct').textContent      = found;
  document.getElementById('rpt-total-bc').textContent     = total;
  document.getElementById('rpt-accuracy').textContent     = accuracy + '%';
  document.getElementById('rpt-misclicks').textContent    = gameState.misclickCount;
  document.getElementById('rpt-max-combo').textContent    = `×${gameState.maxCombo >= 3 ? 2 : gameState.maxCombo === 2 ? 1.5 : 1}`;
  document.getElementById('rpt-bonus').textContent        = `+${gameState.bonusPoints}`;

  // 识别记录
  const list = document.getElementById('rpt-findings-list');
  list.innerHTML = '';
  level.badcases.forEach((bc, i) => {
    const ok  = gameState.foundIds.has(bc.id);
    const row = document.createElement('div');
    row.className = `rpt-finding-row ${ok ? 'found-ok' : 'found-miss'}`;
    row.style.animationDelay = `${i * 0.1}s`;
    row.innerHTML = `
      <span class="rpt-finding-status">${ok ? '✓ 已识别' : '✗ 遗漏'}</span>
      <div>
        <span class="rpt-finding-type">[${bc.type}]</span>
        <span class="rpt-finding-desc">${bc.description}</span>
      </div>`;
    list.appendChild(row);
  });

  const foundTypes  = level.badcases.filter(bc =>  gameState.foundIds.has(bc.id)).map(bc => bc.type);
  const missedTypes = level.badcases.filter(bc => !gameState.foundIds.has(bc.id)).map(bc => bc.type);
  document.getElementById('rpt-analysis-text').textContent   = generateAnalysis(level, foundTypes, missedTypes, accuracy);
  document.getElementById('rpt-suggestion-text').textContent = level.badcases.map(bc => bc.suggestion).join(' ');

  navigateTo('page-results');
}

function generateAnalysis(level, foundTypes, missedTypes, accuracy) {
  const tier = accuracy >= 80 ? 'high' : accuracy >= 50 ? 'mid' : 'low';
  const templates = {
    high: `本轮评测中，评测员准确识别了${foundTypes.join('、')}等关键问题，展现出扎实的 AIGC Badcase 分析能力。`,
    mid:  `本轮识别了${foundTypes.length}/${foundTypes.length + missedTypes.length}处问题（${foundTypes.join('、')}），遗漏了${missedTypes.join('、')}等 Badcase，建议加强对该类问题的敏感度。`,
    low:  `本轮评测覆盖率不足（${accuracy}%），${missedTypes.join('、')}等核心 Badcase 均未识别。建议系统性学习 AIGC Badcase 分类规范后重新评测。`,
  };
  const suffix = ` 综合本轮数据，${level.title}场景下主要存在 ${level.badcases.map(b=>b.type).join('、')} 问题。`;
  return templates[tier] + suffix;
}

/* ═══════════════════════════════════════════════════════════
   Canvas 绘制调度器
   ═══════════════════════════════════════════════════════════ */
let _W = 800, _H = 550, _THUMB = false;

function _callDrawer(key, ctx, W, H, isThumb) {
  _W = W; _H = H; _THUMB = isThumb;
  if (DRAWERS[key]) DRAWERS[key](ctx, W, H, isThumb);
}

/* ───────────── 共用工具 ───────────────────────────────── */
function _bg(ctx, W, H, stops) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  stops.forEach(([p, c]) => g.addColorStop(p, c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}
function _grid(ctx, W, H, color = 'rgba(100,60,200,.06)', step = 40, maxY = 1) {
  ctx.strokeStyle = color; ctx.lineWidth = .5;
  for (let x = 0; x < W; x += step) { ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H*maxY); ctx.stroke(); }
  for (let y = 0; y < H*maxY; y += step) { ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(W,y); ctx.stroke(); }
}
function _watermark(ctx, W, H, txt) {
  ctx.font = `${Math.max(9,W*.012)}px 'Courier New',monospace`;
  ctx.fillStyle = 'rgba(120,180,255,.18)';
  ctx.fillText(txt, W*.03, H*.975);
}
// _hintRing: 画面内不主动显示任何提示圆圈，保留探索乐趣。
// 玩家点击「提示扫描」按钮时由 useHint() 通过 DOM overlay 短暂显示。
function _hintRing(ctx, x, y, rx, ry, color, isThumb) {
  // intentionally blank — hints are DOM-only via useHint()
}

/* ═══════════════════════════════════════════════════════════
   DRAWERS — 每关绘制函数
   ═══════════════════════════════════════════════════════════ */
const DRAWERS = {

  /* ─── 关卡 1：人像生成异常 ─────────────────────────── */
  level1(ctx, W, H, T) {
    _bg(ctx, W, H, [[0,'#1a0e36'],[.75,'#0d0820'],[1,'#080510']]);
    _grid(ctx, W, H);
    // 地板
    _bg(ctx, W, H*H, [[0,'#120c08'],[1,'#070404']]);
    ctx.fillStyle='#120c08'; ctx.fillRect(0,H*.74,W,H*.26);
    ctx.strokeStyle='#2a1a10'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.moveTo(0,H*.74); ctx.lineTo(W,H*.74); ctx.stroke();
    // 桌子
    ctx.fillStyle='#2a1a0c'; ctx.fillRect(W*.08,H*.70,W*.84,H*.06);
    ctx.fillStyle='#3a2a18'; ctx.fillRect(W*.08,H*.70,W*.84,H*.005);
    const cx=W*.5;
    // 身体
    ctx.fillStyle='#0e1830';
    ctx.beginPath();
    ctx.moveTo(cx-W*.15,H*.34); ctx.lineTo(cx+W*.15,H*.34);
    ctx.lineTo(cx+W*.17,H*.70); ctx.lineTo(cx-W*.17,H*.70); ctx.closePath(); ctx.fill();
    // 翻领
    ctx.fillStyle='#091428';
    [[cx-W*.015,cx-W*.11,cx-W*.055,cx-W*.01],[cx+W*.015,cx+W*.11,cx+W*.055,cx+W*.01]].forEach(([a,b,c,d])=>{
      ctx.beginPath();
      ctx.moveTo(a,H*.34); ctx.lineTo(b,H*.38); ctx.lineTo(c,H*.53); ctx.lineTo(d,H*.45);
      ctx.closePath(); ctx.fill();
    });
    ctx.fillStyle='#d8ddf0'; ctx.fillRect(cx-W*.016,H*.34,W*.032,H*.22);
    ctx.fillStyle='#3c0a2c';
    ctx.beginPath(); ctx.moveTo(cx,H*.36); ctx.lineTo(cx-W*.012,H*.44); ctx.lineTo(cx,H*.53); ctx.lineTo(cx+W*.012,H*.44); ctx.closePath(); ctx.fill();
    // BADCASE3 左肩过大
    ctx.fillStyle='#0e1830';
    ctx.beginPath(); ctx.ellipse(cx+W*.15,H*.345,W*.075,H*.055,.18,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx-W*.17,H*.345,W*.115,H*.075,-.18,0,Math.PI*2); ctx.fill();
    _hintRing(ctx,cx-W*.17,H*.345,W*.115,H*.075,'rgba(255,100,30,.35)',T);
    // 颈
    ctx.fillStyle='#c8a07a'; ctx.fillRect(cx-W*.025,H*.275,W*.05,H*.07);
    // BADCASE2 头/脸
    ctx.fillStyle='#d4a87c';
    ctx.beginPath(); ctx.ellipse(cx,H*.195,W*.095,H*.105,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#150800';
    ctx.beginPath(); ctx.ellipse(cx,H*.115,W*.092,H*.055,0,0,Math.PI*2); ctx.fill();
    ctx.fillRect(cx-W*.092,H*.09,W*.184,H*.068);
    // 左眼正常
    ctx.fillStyle='#180800';
    ctx.beginPath(); ctx.ellipse(cx-W*.03,H*.198,W*.018,H*.012,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='rgba(255,255,255,.6)';
    ctx.beginPath(); ctx.ellipse(cx-W*.025,H*.194,W*.005,H*.004,0,0,Math.PI*2); ctx.fill();
    // 右眼偏高（BADCASE）
    ctx.fillStyle='#180800';
    ctx.beginPath(); ctx.ellipse(cx+W*.03,H*.176,W*.022,H*.01,.25,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=.32; ctx.fillStyle='#6a3a18';
    ctx.beginPath(); ctx.ellipse(cx+W*.03,H*.197,W*.018,H*.009,0,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=1;
    _hintRing(ctx,cx+W*.03,H*.187,W*.04,H*.03,'rgba(255,30,80,.3)',T);
    // 鼻/嘴
    ctx.fillStyle='#b88060';
    ctx.beginPath(); ctx.moveTo(cx,H*.198); ctx.lineTo(cx-W*.016,H*.222); ctx.lineTo(cx+W*.016,H*.222); ctx.closePath(); ctx.fill();
    ctx.strokeStyle='#8a5030'; ctx.lineWidth=2.2; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(cx-W*.042,H*.238); ctx.quadraticCurveTo(cx-W*.005,H*.254,cx+W*.056,H*.233); ctx.stroke();
    // 左臂
    ctx.fillStyle='#c8a07a';
    [[cx-W*.15,H*.36,cx-W*.24,H*.48,cx-W*.21,H*.5,cx-W*.12,H*.38],
     [cx-W*.24,H*.48,cx-W*.30,H*.63,cx-W*.26,H*.64,cx-W*.20,H*.5]].forEach(p=>{
      ctx.beginPath(); ctx.moveTo(p[0],p[1]); ctx.lineTo(p[2],p[3]); ctx.lineTo(p[4],p[5]); ctx.lineTo(p[6],p[7]); ctx.closePath(); ctx.fill();
    });
    // 右臂
    [[cx+W*.15,H*.36,cx+W*.30,H*.46,cx+W*.28,H*.49,cx+W*.13,H*.39],
     [cx+W*.30,H*.46,cx+W*.42,H*.59,cx+W*.39,H*.62,cx+W*.27,H*.49]].forEach(p=>{
      ctx.beginPath(); ctx.moveTo(p[0],p[1]); ctx.lineTo(p[2],p[3]); ctx.lineTo(p[4],p[5]); ctx.lineTo(p[6],p[7]); ctx.closePath(); ctx.fill();
    });
    // BADCASE1 6根手指
    const hx=W*.72, hy=H*.66;
    ctx.fillStyle='#c8a07a';
    ctx.beginPath(); ctx.ellipse(hx,hy+H*.024,W*.042,H*.032,0,0,Math.PI*2); ctx.fill();
    [[-W*.026,-H*.055,W*.014,H*.048,-.22],[-W*.01,-H*.062,W*.014,H*.054,-.06],
     [W*.006,-H*.062,W*.014,H*.052,.09],[W*.022,-H*.054,W*.013,H*.046,.25],
     [W*.035,-H*.04,W*.012,H*.036,.42],[-W*.04,-H*.038,W*.01,H*.032,-.42]].forEach(([dx,dy,fw,fh,ang],i)=>{
      ctx.save(); ctx.translate(hx+dx,hy+dy); ctx.rotate(ang);
      ctx.fillStyle=i===5?'#d8b898':'#c8a07a';
      ctx.beginPath(); ctx.roundRect(-fw/2,0,fw,fh,fw/2); ctx.fill();
      ctx.restore();
    });
    _hintRing(ctx,hx,hy,W*.075,H*.065,'rgba(0,200,255,.28)',T);
    _watermark(ctx,W,H,'AI-GENERATED · PortraitGen-v3.2 · IMG_ID:A-7823');
  },

  /* ─── 关卡 2：电商广告图异常 ───────────────────────── */
  level2(ctx, W, H, T) {
    const bg=ctx.createLinearGradient(0,0,W,H);
    bg.addColorStop(0,'#d8d8e8'); bg.addColorStop(.5,'#e8e8f2'); bg.addColorStop(1,'#c8c8d8');
    ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);
    const glow=ctx.createRadialGradient(W*.5,H*.3,0,W*.5,H*.3,W*.55);
    glow.addColorStop(0,'rgba(255,255,255,.7)'); glow.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=glow; ctx.fillRect(0,0,W,H);
    const tY=H*.65;
    ctx.fillStyle='rgba(200,210,230,.55)'; ctx.fillRect(W*.04,tY,W*.92,H*.07);
    ctx.fillStyle='rgba(255,255,255,.7)';  ctx.fillRect(W*.04,tY,W*.92,H*.008);
    ctx.fillStyle='rgba(150,160,180,.4)';  ctx.fillRect(W*.04,tY+H*.07,W*.92,H*.005);
    const bx=W*.52,bw=W*.14,bTop=H*.12;
    const bGrd=ctx.createLinearGradient(bx-bw/2,0,bx+bw/2,0);
    bGrd.addColorStop(0,'#8a6a30'); bGrd.addColorStop(.3,'#e8c060'); bGrd.addColorStop(.7,'#d4a840'); bGrd.addColorStop(1,'#7a5820');
    ctx.fillStyle=bGrd; ctx.beginPath(); ctx.roundRect(bx-bw/2,bTop,bw,tY-bTop,[6,6,3,3]); ctx.fill();
    ctx.fillStyle='#c89030'; ctx.beginPath(); ctx.roundRect(bx-bw*.45,bTop-H*.04,bw*.9,H*.05,[4,4,0,0]); ctx.fill();
    const capGrd=ctx.createLinearGradient(0,bTop-H*.1,0,bTop-H*.04);
    capGrd.addColorStop(0,'#b0b0c8'); capGrd.addColorStop(.5,'#f0f0f8'); capGrd.addColorStop(1,'#9090a8');
    ctx.fillStyle=capGrd; ctx.beginPath(); ctx.roundRect(bx-bw*.3,bTop-H*.1,bw*.6,H*.07,3); ctx.fill();
    // BADCASE1 乱码标签
    const lY=H*.13,lH=H*.16;
    ctx.fillStyle='rgba(240,235,210,.92)'; ctx.fillRect(bx-bw*.45,lY,bw*.9,lH);
    ctx.textAlign='center';
    ctx.font=`bold ${Math.max(7,W*.018)}px serif`; ctx.fillStyle='#3a2800'; ctx.fillText('LUXE',bx,lY+lH*.28);
    ctx.font=`${Math.max(6,W*.012)}px 'Courier New',monospace`; ctx.fillStyle='#2a1800';
    ctx.fillText('ᎶᎶ⬛✗Ω♦ᎷᎸ',bx,lY+lH*.52);
    ctx.fillText('▓▒░█╬╩╦╠',bx,lY+lH*.70);
    ctx.fillText('EAU DE ☢⁂⚐',bx,lY+lH*.88);
    ctx.textAlign='left';
    if(!T){ ctx.strokeStyle='rgba(255,50,80,.35)'; ctx.lineWidth=1.5; ctx.setLineDash([4,3]); ctx.strokeRect(bx-bw*.47,lY-2,bw*.94,lH+4); ctx.setLineDash([]); }
    // BADCASE2 杯穿模
    const cupX=W*.30,cupY=tY-H*.06;
    ctx.fillStyle='#a05828';
    ctx.beginPath(); ctx.ellipse(cupX,tY+H*.025,W*.035,H*.018,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#c07030';
    ctx.beginPath(); ctx.moveTo(cupX-W*.04,cupY); ctx.lineTo(cupX+W*.04,cupY); ctx.lineTo(cupX+W*.035,tY+H*.025); ctx.lineTo(cupX-W*.035,tY+H*.025); ctx.closePath(); ctx.fill();
    ctx.fillStyle='#e8c080'; ctx.beginPath(); ctx.ellipse(cupX,cupY,W*.04,H*.014,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#3a1800'; ctx.beginPath(); ctx.ellipse(cupX,cupY,W*.033,H*.01,0,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle='#c07030'; ctx.lineWidth=W*.014; ctx.lineCap='round';
    ctx.beginPath(); ctx.arc(cupX+W*.052,cupY+H*.025,H*.03,-Math.PI*.4,Math.PI*.4); ctx.stroke();
    ctx.strokeStyle='rgba(200,210,230,.9)'; ctx.lineWidth=3;
    ctx.beginPath(); ctx.moveTo(cupX-W*.06,tY); ctx.lineTo(cupX+W*.08,tY); ctx.stroke();
    _hintRing(ctx,cupX,tY,W*.065,H*.04,'rgba(255,100,30,.35)',T);
    // BADCASE3 漂浮剪刀
    const scx=W*.80,scy=H*.33;
    ctx.save(); ctx.translate(scx,scy); ctx.rotate(.4);
    ctx.strokeStyle='#5a5a6a'; ctx.lineWidth=W*.012; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(-W*.035,-H*.05); ctx.lineTo(W*.03,H*.04); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(W*.02,-H*.05); ctx.lineTo(-W*.03,H*.04); ctx.stroke();
    ctx.strokeStyle='#888898'; ctx.lineWidth=W*.01;
    ctx.beginPath(); ctx.ellipse(-W*.02,H*.055,W*.022,H*.025,-.2,0,Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(W*.02,H*.06,W*.02,H*.022,.2,0,Math.PI*2); ctx.stroke();
    ctx.fillStyle='#aaaabc'; ctx.beginPath(); ctx.arc(0,0,W*.01,0,Math.PI*2); ctx.fill();
    ctx.restore();
    _hintRing(ctx,scx,scy,W*.065,H*.07,'rgba(192,64,255,.35)',T);
    _watermark(ctx,W,H,'AI-GENERATED · ProductShot-v2.1 · IMG_ID:E-4421');
  },

  /* ─── 关卡 3：视频帧连续性 ─────────────────────────── */
  level3(ctx, W, H, T) {
    const MID=W*.5;
    // Frame1 背景
    _bg(ctx,W,H,[[0,'#0e2040'],[1,'#0a1428']]);
    ctx.fillStyle='#1a3050'; ctx.fillRect(0,H*.72,MID,H*.28);
    ctx.strokeStyle='#253a5c'; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(0,H*.72); ctx.lineTo(MID,H*.72); ctx.stroke();
    _grid(ctx,MID,H,'rgba(0,150,255,.05)',30,.72);
    _drawPersonF3(ctx,W*.22,W,H,false,false,T);
    ctx.fillStyle='rgba(0,150,255,.15)'; ctx.beginPath(); ctx.roundRect(W*.03,H*.05,W*.14,H*.055,3); ctx.fill();
    ctx.font=`bold ${Math.max(8,W*.014)}px 'Courier New',monospace`;
    ctx.fillStyle='rgba(100,200,255,.8)'; ctx.fillText('FRAME  01',W*.04,H*.085);
    // Frame2 背景（突变）
    const bg2=ctx.createLinearGradient(MID,0,W,H);
    bg2.addColorStop(0,'#301808'); bg2.addColorStop(1,'#1a0c04');
    ctx.fillStyle=bg2; ctx.fillRect(MID,0,W-MID,H);
    ctx.fillStyle='#3a2010'; ctx.fillRect(MID,H*.72,W-MID,H*.28);
    const wg=ctx.createRadialGradient(W*.75,H*.3,0,W*.75,H*.3,W*.3);
    wg.addColorStop(0,'rgba(255,120,40,.12)'); wg.addColorStop(1,'rgba(255,120,40,0)');
    ctx.fillStyle=wg; ctx.fillRect(MID,0,W-MID,H);
    _drawPersonF3(ctx,W*.73,W,H,true,true,T);
    ctx.fillStyle='rgba(255,120,40,.15)'; ctx.beginPath(); ctx.roundRect(W*.53,H*.05,W*.14,H*.055,3); ctx.fill();
    ctx.fillStyle='rgba(255,160,80,.8)'; ctx.fillText('FRAME  02',W*.54,H*.085);
    // 帧分界
    ctx.strokeStyle='rgba(255,255,255,.7)'; ctx.lineWidth=2; ctx.setLineDash([6,4]);
    ctx.beginPath(); ctx.moveTo(MID,0); ctx.lineTo(MID,H); ctx.stroke();
    ctx.setLineDash([]);
    if(!T){
      ctx.strokeStyle='rgba(255,50,100,.45)'; ctx.lineWidth=3;
      ctx.beginPath(); ctx.moveTo(MID,H*.35); ctx.lineTo(MID,H*.65); ctx.stroke();
      _hintRing(ctx,MID,H*.5,W*.06,H*.07,'rgba(255,50,100,.3)',false);
    }
    _watermark(ctx,W,H,'AI-GENERATED · VideoGen-v1.4 · VIDEO_ID:V-2291 · 24fps');
  },

  /* ─── 关卡 4：建筑效果图异常 ───────────────────────── */
  level4(ctx, W, H, T) {
    // 日落天空
    const sky=ctx.createLinearGradient(0,0,0,H*.65);
    sky.addColorStop(0,'#1a1040'); sky.addColorStop(.4,'#6030a0'); sky.addColorStop(.8,'#e05820'); sky.addColorStop(1,'#f08030');
    ctx.fillStyle=sky; ctx.fillRect(0,0,W,H*.65);
    // 地面
    ctx.fillStyle='#1a1a20'; ctx.fillRect(0,H*.65,W,H*.35);
    // 地平线发光
    const hg=ctx.createLinearGradient(0,H*.62,0,H*.7);
    hg.addColorStop(0,'rgba(240,130,60,.4)'); hg.addColorStop(1,'rgba(240,130,60,0)');
    ctx.fillStyle=hg; ctx.fillRect(0,H*.62,W,H*.08);

    // 建筑主体
    const bx=W*.3,bw=W*.35,bTop=H*.04;
    const bGrd=ctx.createLinearGradient(bx,0,bx+bw,0);
    bGrd.addColorStop(0,'#1a2030'); bGrd.addColorStop(.5,'#283848'); bGrd.addColorStop(1,'#1a2030');
    ctx.fillStyle=bGrd; ctx.fillRect(bx,bTop,bw,H*.61);

    // 玻璃幕墙窗格 (BADCASE2 纹理重复)
    const cellW=bw/4, cellH=H*.08;
    for(let col=0;col<4;col++){
      for(let row=0;row<6;row++){
        const wx=bx+col*cellW, wy=bTop+row*cellH;
        // 每格相同的反射（明显复制粘贴）
        const wGrd=ctx.createLinearGradient(wx,wy,wx+cellW,wy+cellH);
        wGrd.addColorStop(0,'rgba(100,180,255,.15)'); wGrd.addColorStop(.4,'rgba(200,240,255,.35)'); wGrd.addColorStop(1,'rgba(80,150,220,.1)');
        ctx.fillStyle=wGrd; ctx.fillRect(wx+2,wy+2,cellW-4,cellH-4);
        // 窗格线
        ctx.strokeStyle='rgba(80,120,180,.5)'; ctx.lineWidth=1;
        ctx.strokeRect(wx+2,wy+2,cellW-4,cellH-4);
        // 重复反射亮斑（完全一样）
        ctx.fillStyle='rgba(255,255,255,.18)';
        ctx.fillRect(wx+cellW*.15,wy+cellH*.1,cellW*.3,cellH*.08);
      }
    }
    if(!T){ _hintRing(ctx,bx+bw*.5,H*.42,bw*.28,H*.12,'rgba(0,255,100,.3)',false); }

    // BADCASE1 光影错误 — 太阳在左，阴影也在左（方向矛盾）
    // 太阳（明亮，左侧高位）
    ctx.fillStyle='#ffdd00';
    ctx.beginPath(); ctx.arc(W*.12,H*.18,W*.032,0,Math.PI*2); ctx.fill();
    const sunGlow=ctx.createRadialGradient(W*.12,H*.18,0,W*.12,H*.18,W*.1);
    sunGlow.addColorStop(0,'rgba(255,220,0,.5)'); sunGlow.addColorStop(1,'rgba(255,200,0,0)');
    ctx.fillStyle=sunGlow; ctx.fillRect(0,0,W*.35,H*.5);
    // 错误阴影：光源在左 → 阴影应在右，但此处投向左（更深色、更明显）
    ctx.fillStyle='rgba(0,0,0,.65)';
    ctx.beginPath(); ctx.moveTo(bx,H*.65); ctx.lineTo(bx-W*.18,H*.65); ctx.lineTo(bx-W*.1,H*.75); ctx.lineTo(bx+W*.04,H*.75); ctx.closePath(); ctx.fill();
    // 正确方向参考：浅色虚线标出正确阴影位置（右侧）提供对比
    ctx.strokeStyle='rgba(255,200,0,.25)'; ctx.lineWidth=1.5; ctx.setLineDash([4,4]);
    ctx.beginPath(); ctx.moveTo(bx+bw,H*.65); ctx.lineTo(bx+bw+W*.16,H*.65); ctx.lineTo(bx+bw+W*.1,H*.73); ctx.lineTo(bx+bw-W*.04,H*.73); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([]);

    // BADCASE3 透视畸变 — 右侧楼边线向外扩散
    ctx.strokeStyle='#506080'; ctx.lineWidth=2;
    // 正常左侧竖线（收敛）
    for(let i=0;i<3;i++){
      ctx.beginPath();
      ctx.moveTo(bx+i*bw/5, bTop);
      ctx.lineTo(bx+i*bw/5+W*.01, H*.65); // 微微收敛
      ctx.stroke();
    }
    // 异常右侧竖线（向外扩散）
    ctx.strokeStyle='#607090';
    for(let i=3;i<6;i++){
      const topX=bx+i*bw*.22;
      const botX=topX+(i-2)*W*.04; // 向外扩散
      ctx.beginPath(); ctx.moveTo(topX,bTop); ctx.lineTo(botX,H*.65); ctx.stroke();
    }
    if(!T){ _hintRing(ctx,W*.76,H*.66,W*.07,H*.07,'rgba(192,64,255,.35)',false); }

    // 树木剪影
    [W*.08,W*.14,W*.82,W*.88].forEach(tx=>{
      ctx.fillStyle='#0d180d';
      ctx.beginPath(); ctx.moveTo(tx,H*.65); ctx.lineTo(tx-W*.03,H*.48); ctx.lineTo(tx+W*.03,H*.48); ctx.closePath(); ctx.fill();
    });
    _watermark(ctx,W,H,'AI-GENERATED · ArchViz-v4.0 · IMG_ID:B-1102');
  },

  /* ─── 关卡 5：动物写真异常 ─────────────────────────── */
  level5(ctx, W, H, T) {
    // 丛林背景
    _bg(ctx,W,H,[[0,'#0a1a08'],[.5,'#142808'],[1,'#0e1e08']]);
    // 光斑（从右上方来）
    const lg=ctx.createRadialGradient(W*.85,H*.1,0,W*.85,H*.1,W*.6);
    lg.addColorStop(0,'rgba(200,255,120,.2)'); lg.addColorStop(1,'rgba(200,255,120,0)');
    ctx.fillStyle=lg; ctx.fillRect(0,0,W,H);
    // 草地
    ctx.fillStyle='#182808'; ctx.fillRect(0,H*.68,W,H*.32);
    ctx.strokeStyle='#203010'; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(0,H*.68); ctx.lineTo(W,H*.68); ctx.stroke();
    // 草叶
    ctx.strokeStyle='#204010'; ctx.lineWidth=2;
    for(let i=0;i<30;i++){
      const gx=Math.random()*W, gy=H*.68;
      ctx.beginPath(); ctx.moveTo(gx,gy); ctx.quadraticCurveTo(gx+(Math.random()-.5)*W*.04,gy-H*.06,gx+(Math.random()-.5)*W*.02,gy-H*.1); ctx.stroke();
    }

    // 豹子身体
    const lx=W*.5, ly=H*.52; // 身体中心
    ctx.fillStyle='#d4a030';
    ctx.beginPath(); ctx.ellipse(lx,ly,W*.22,H*.15,-.1,0,Math.PI*2); ctx.fill();
    // 头
    ctx.beginPath(); ctx.ellipse(lx+W*.22,ly-H*.04,W*.1,H*.1,0,0,Math.PI*2); ctx.fill();
    // 耳朵
    ctx.fillStyle='#c09020';
    ctx.beginPath(); ctx.moveTo(lx+W*.18,ly-H*.1); ctx.lineTo(lx+W*.14,ly-H*.18); ctx.lineTo(lx+W*.24,ly-H*.14); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(lx+W*.26,ly-H*.1); ctx.lineTo(lx+W*.3,ly-H*.18); ctx.lineTo(lx+W*.34,ly-H*.14); ctx.closePath(); ctx.fill();
    // 腿（右前正常）
    ctx.fillStyle='#c89828';
    ctx.beginPath(); ctx.ellipse(lx+W*.15,ly+H*.15,W*.03,H*.12,-.1,0,Math.PI*2); ctx.fill();
    // 腿（右后正常）
    ctx.beginPath(); ctx.ellipse(lx-W*.06,ly+H*.15,W*.03,H*.11,.1,0,Math.PI*2); ctx.fill();

    // BADCASE1 左后腿融入草地
    const grad=ctx.createLinearGradient(lx-W*.18,ly+H*.1,lx-W*.18,ly+H*.25);
    grad.addColorStop(0,'#c09020'); grad.addColorStop(.6,'rgba(192,144,32,.4)'); grad.addColorStop(1,'rgba(24,40,8,0)');
    ctx.fillStyle=grad;
    ctx.beginPath(); ctx.ellipse(lx-W*.18,ly+H*.15,W*.032,H*.12,.05,0,Math.PI*2); ctx.fill();
    _hintRing(ctx,lx-W*.18,ly+H*.22,W*.06,H*.08,'rgba(0,200,255,.35)',T);

    // BADCASE4 光影错误 - 阴影方向错（光从右上，阴影也在右）
    ctx.fillStyle='rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.ellipse(lx+W*.12,ly+H*.25,W*.12,H*.04,.3,0,Math.PI*2); ctx.fill(); // 阴影在右（光在右上，应在左下）
    _hintRing(ctx,lx+W*.12,H*.27,W*.1,H*.05,'rgba(255,150,0,.35)',T);

    // BADCASE2 纹理重复 - 斑纹
    const spotColor='#2a1800';
    const spots=[[-W*.08,-H*.05],[0,-H*.06],[W*.1,-H*.04],[W*.08,H*.02],[-W*.05,H*.03],[W*.02,H*.05]];
    spots.forEach(([dx,dy])=>{
      ctx.fillStyle=spotColor;
      ctx.beginPath(); ctx.ellipse(lx+dx,ly+dy,W*.025,H*.02,Math.random()*.5,0,Math.PI*2); ctx.fill();
    });
    // 明显复制的补丁（BADCASE）
    const patchX=lx+W*.06, patchY=ly+H*.03;
    ctx.fillStyle='rgba(42,24,0,.9)';
    [[0,0],[W*.04,0],[W*.02,-H*.03],[-W*.02,H*.02],[W*.04,-H*.02]].forEach(([dx,dy])=>{
      ctx.beginPath(); ctx.ellipse(patchX+dx,patchY+dy,W*.025,H*.02,.3,0,Math.PI*2); ctx.fill();
    });
    ctx.strokeStyle='rgba(255,80,80,.2)'; ctx.lineWidth=1; ctx.setLineDash([3,3]);
    if(!T){ ctx.strokeRect(patchX-W*.06,patchY-H*.06,W*.15,H*.12); ctx.setLineDash([]); }
    _hintRing(ctx,patchX,patchY,W*.08,H*.07,'rgba(255,100,0,.3)',T);

    // BADCASE3 尾巴过粗
    const tGrd=ctx.createLinearGradient(lx-W*.15,ly,lx-W*.38,ly+H*.1);
    tGrd.addColorStop(0,'#d4a030'); tGrd.addColorStop(1,'#a07820');
    ctx.fillStyle=tGrd;
    ctx.beginPath(); ctx.moveTo(lx-W*.15,ly-H*.02); ctx.quadraticCurveTo(lx-W*.28,ly+H*.05,lx-W*.38,ly+H*.08);
    ctx.lineWidth=W*.07; // 异常粗尾巴
    ctx.strokeStyle='#c89020';
    ctx.beginPath();
    ctx.moveTo(lx-W*.12,ly); ctx.quadraticCurveTo(lx-W*.26,ly+H*.06,lx-W*.4,ly+H*.1);
    ctx.lineWidth=W*.065; ctx.lineCap='round'; ctx.stroke();
    _hintRing(ctx,lx-W*.3,ly+H*.07,W*.07,H*.06,'rgba(255,100,30,.35)',T);

    // 眼睛
    ctx.fillStyle='#40e040'; ctx.beginPath(); ctx.ellipse(lx+W*.26,ly-H*.06,W*.018,H*.022,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#150800'; ctx.beginPath(); ctx.ellipse(lx+W*.26,ly-H*.06,W*.008,H*.018,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#60e060'; ctx.beginPath(); ctx.ellipse(lx+W*.31,ly-H*.06,W*.018,H*.022,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#150800'; ctx.beginPath(); ctx.ellipse(lx+W*.31,ly-H*.06,W*.008,H*.018,0,0,Math.PI*2); ctx.fill();
    _watermark(ctx,W,H,'AI-GENERATED · WildlifeGen-v2.3 · IMG_ID:W-5581');
  },

  /* ─── 关卡 6：多人合影异常 ─────────────────────────── */
  level6(ctx, W, H, T) {
    _bg(ctx,W,H,[[0,'#e0ddd8'],[1,'#c8c4be']]);
    // 地板线
    ctx.fillStyle='#b8b4ae'; ctx.fillRect(0,H*.78,W,H*.22);
    ctx.strokeStyle='#a0a098'; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(0,H*.78); ctx.lineTo(W,H*.78); ctx.stroke();
    // 背景装饰
    ctx.fillStyle='rgba(200,195,190,.5)'; ctx.fillRect(W*.1,H*.05,W*.35,H*.7);
    ctx.fillStyle='rgba(200,195,190,.5)'; ctx.fillRect(W*.55,H*.05,W*.35,H*.7);

    // 人物1（左，正常）
    const p1x=W*.33;
    _drawPersonP6(ctx,p1x,W,H,false,false,false);

    // 人物2（右，异常）
    const p2x=W*.67;
    _drawPersonP6(ctx,p2x,W,H,true,true,true);

    // BADCASE2 肢体融合 — 两人相邻手臂区域
    const mergeX=W*.5, mergeY=H*.53;
    const mGrd=ctx.createRadialGradient(mergeX,mergeY,0,mergeX,mergeY,W*.06);
    mGrd.addColorStop(0,'rgba(180,140,100,.8)'); mGrd.addColorStop(1,'rgba(180,140,100,0)');
    ctx.fillStyle=mGrd;
    ctx.beginPath(); ctx.ellipse(mergeX,mergeY,W*.08,H*.07,0,0,Math.PI*2); ctx.fill();
    // 融合无边界效果
    ctx.fillStyle='rgba(190,150,110,.6)';
    ctx.beginPath(); ctx.ellipse(mergeX-W*.01,mergeY,W*.06,H*.05,.1,0,Math.PI*2); ctx.fill();
    _hintRing(ctx,mergeX,mergeY,W*.08,H*.07,'rgba(0,200,255,.35)',T);

    _watermark(ctx,W,H,'AI-GENERATED · PortraitGroup-v1.8 · IMG_ID:G-3309');
  },

  /* ─── 关卡 7：AI 海报排版异常 ─────────────────────── */
  level7(ctx, W, H, T) {
    _bg(ctx,W,H,[[0,'#080818'],[1,'#040410']]);
    // 蓝色产品区（左半）
    const prGrd=ctx.createLinearGradient(0,0,W*.5,H);
    prGrd.addColorStop(0,'#0a1840'); prGrd.addColorStop(1,'#050e28');
    ctx.fillStyle=prGrd; ctx.fillRect(0,0,W*.52,H);
    // 白色背景区（右半）
    ctx.fillStyle='#f0f0f5'; ctx.fillRect(W*.52,0,W*.48,H);

    // BADCASE2 色彩溢出（蓝色从左侧产品区渗入右侧白色区域，峰值在边界右侧）
    const bleedGrd=ctx.createLinearGradient(W*.48,0,W*.68,0);
    bleedGrd.addColorStop(0,'rgba(20,80,200,.0)'); bleedGrd.addColorStop(.2,'rgba(20,80,200,.7)'); bleedGrd.addColorStop(.55,'rgba(20,80,200,.25)'); bleedGrd.addColorStop(1,'rgba(20,80,200,0)');
    ctx.fillStyle=bleedGrd; ctx.fillRect(W*.48,0,W*.22,H);
    _hintRing(ctx,W*.28,H*.52,W*.12,H*.15,'rgba(0,200,255,.3)',T);

    // 产品（手机/设备）
    const devGrd=ctx.createLinearGradient(W*.12,H*.25,W*.4,H*.8);
    devGrd.addColorStop(0,'#304878'); devGrd.addColorStop(1,'#182438');
    ctx.fillStyle=devGrd;
    ctx.beginPath(); ctx.roundRect(W*.12,H*.2,W*.28,H*.58,W*.02); ctx.fill();
    ctx.strokeStyle='rgba(100,160,255,.6)'; ctx.lineWidth=2;
    ctx.beginPath(); ctx.roundRect(W*.12,H*.2,W*.28,H*.58,W*.02); ctx.stroke();
    // 屏幕
    ctx.fillStyle='#0a1830';
    ctx.beginPath(); ctx.roundRect(W*.15,H*.24,W*.22,H*.48,W*.01); ctx.fill();
    ctx.fillStyle='rgba(100,180,255,.3)';
    ctx.beginPath(); ctx.roundRect(W*.15,H*.24,W*.22,H*.48,W*.01); ctx.fill();

    // BADCASE1 标题乱码
    ctx.font=`bold ${Math.max(14,W*.032)}px 'Arial',sans-serif`;
    ctx.fillStyle='#ffffff'; ctx.textAlign='center';
    ctx.fillText('TECH◈⬛✗ΩᎶ',W*.72,H*.14);
    ctx.font=`${Math.max(10,W*.018)}px sans-serif`; ctx.fillStyle='rgba(255,255,255,.7)';
    ctx.fillText('▓▒░ NEW PRODUCT ╬╩',W*.72,H*.21);
    ctx.textAlign='left';
    if(!T){ ctx.strokeStyle='rgba(255,50,80,.4)'; ctx.lineWidth=1.5; ctx.setLineDash([4,3]); ctx.strokeRect(W*.52,H*.07,W*.42,H*.18); ctx.setLineDash([]); }
    _hintRing(ctx,W*.73,H*.15,W*.16,H*.08,'rgba(255,50,80,.3)',T);

    // BADCASE3 透视畸变 — 展台与产品透视不一致
    // 产品展台（错误透视）
    ctx.fillStyle='rgba(255,255,255,.9)';
    ctx.beginPath(); ctx.moveTo(W*.54,H*.88); ctx.lineTo(W*.95,H*.88); ctx.lineTo(W*.88,H*.72); ctx.lineTo(W*.62,H*.68); ctx.closePath(); ctx.fill(); // 透视角度和产品不符
    ctx.strokeStyle='rgba(180,180,200,.5)'; ctx.lineWidth=1;
    ctx.beginPath(); ctx.moveTo(W*.54,H*.88); ctx.lineTo(W*.95,H*.88); ctx.lineTo(W*.88,H*.72); ctx.lineTo(W*.62,H*.68); ctx.closePath(); ctx.stroke();
    _hintRing(ctx,W*.73,H*.78,W*.12,H*.08,'rgba(192,64,255,.35)',T);

    // BADCASE4 手表（语义不一致）
    const wx=W*.85, wy=H*.35;
    ctx.strokeStyle='#c0a040'; ctx.lineWidth=W*.018; ctx.lineCap='round';
    ctx.beginPath(); ctx.arc(wx,wy,W*.04,0,Math.PI*2); ctx.stroke();
    ctx.fillStyle='#0a1020'; ctx.beginPath(); ctx.arc(wx,wy,W*.033,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle='#80c0ff'; ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.moveTo(wx,wy); ctx.lineTo(wx,wy-W*.022); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wx,wy); ctx.lineTo(wx+W*.018,wy+H*.01); ctx.stroke();
    ctx.strokeStyle='#c0a040'; ctx.lineWidth=W*.015;
    ctx.beginPath(); ctx.moveTo(wx,wy-W*.04); ctx.lineTo(wx,wy-W*.055); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wx,wy+W*.04); ctx.lineTo(wx,wy+W*.055); ctx.stroke();
    _hintRing(ctx,wx,wy,W*.065,H*.07,'rgba(192,64,255,.3)',T);

    _watermark(ctx,W,H,'AI-GENERATED · PosterGen-v3.0 · IMG_ID:P-8871');
  },

  /* ─── 关卡 8：室内场景异常 ─────────────────────────── */
  level8(ctx, W, H, T) {
    _bg(ctx,W,H,[[0,'#e8ddd0'],[.6,'#d8cec0'],[1,'#c8bfb0']]);
    // 地板
    ctx.fillStyle='#c0b090'; ctx.fillRect(0,H*.68,W,H*.32);
    // 地板纹理
    ctx.strokeStyle='rgba(180,160,120,.4)'; ctx.lineWidth=1;
    for(let gx=0;gx<W;gx+=W*.1){ ctx.beginPath(); ctx.moveTo(gx,H*.68); ctx.lineTo(gx+W*.05,H); ctx.stroke(); }
    ctx.strokeStyle='rgba(180,160,120,.25)'; ctx.lineWidth=.5;
    for(let gy=H*.68;gy<H;gy+=H*.06){ ctx.beginPath(); ctx.moveTo(0,gy); ctx.lineTo(W,gy); ctx.stroke(); }

    // 墙面
    ctx.fillStyle='rgba(220,215,205,.5)'; ctx.fillRect(W*.05,H*.05,W*.55,H*.6);
    // 窗户
    ctx.fillStyle='rgba(200,230,255,.6)'; ctx.fillRect(W*.12,H*.08,W*.2,H*.4);
    ctx.strokeStyle='rgba(150,180,200,.8)'; ctx.lineWidth=W*.008;
    ctx.strokeRect(W*.12,H*.08,W*.2,H*.4);
    ctx.beginPath(); ctx.moveTo(W*.22,H*.08); ctx.lineTo(W*.22,H*.48); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(W*.12,H*.28); ctx.lineTo(W*.32,H*.28); ctx.stroke();

    // BADCASE1 阴影方向错（窗户光源在左，阴影却向左延伸，方向矛盾）
    ctx.fillStyle='rgba(0,0,0,.45)';
    ctx.beginPath(); ctx.moveTo(W*.42,H*.58); ctx.lineTo(W*.22,H*.7); ctx.lineTo(W*.28,H*.72); ctx.lineTo(W*.5,H*.62); ctx.closePath(); ctx.fill();
    // 箭头标注阴影方向（向左错误方向）
    ctx.strokeStyle='rgba(255,100,0,.5)'; ctx.lineWidth=2; ctx.setLineDash([3,3]);
    ctx.beginPath(); ctx.moveTo(W*.42,H*.64); ctx.lineTo(W*.24,H*.69); ctx.stroke();
    ctx.setLineDash([]);
    _hintRing(ctx,W*.25,H*.35,W*.1,H*.15,'rgba(255,150,0,.35)',T);

    // 沙发（主体）
    ctx.fillStyle='#8090a0';
    ctx.beginPath(); ctx.roundRect(W*.08,H*.5,W*.5,H*.25,W*.015); ctx.fill();
    ctx.fillStyle='#9aa8b8';
    ctx.beginPath(); ctx.roundRect(W*.08,H*.45,W*.5,H*.09,W*.015); ctx.fill();
    // 沙发腿
    ctx.fillStyle='#604030';
    [[W*.11,H*.74],[W*.16,H*.74],[W*.5,H*.74],[W*.55,H*.74]].forEach(([lx,ly])=>{
      ctx.fillRect(lx,ly,W*.02,H*.04);
    });

    // 橙色抱枕
    ctx.fillStyle='#e06010';
    ctx.beginPath(); ctx.roundRect(W*.22,H*.46,W*.12,H*.12,W*.02); ctx.fill();
    ctx.fillStyle='#f07020';
    ctx.beginPath(); ctx.roundRect(W*.24,H*.47,W*.08,H*.09,W*.015); ctx.fill();

    // BADCASE3 色彩溢出（橙色晕染到沙发）
    const cGrd=ctx.createRadialGradient(W*.28,H*.52,0,W*.28,H*.52,W*.18);
    cGrd.addColorStop(0,'rgba(224,100,16,.3)'); cGrd.addColorStop(1,'rgba(224,100,16,0)');
    ctx.fillStyle=cGrd; ctx.fillRect(0,H*.4,W*.6,H*.35);
    _hintRing(ctx,W*.36,H*.52,W*.12,H*.1,'rgba(255,100,0,.35)',T);

    // 茶几
    ctx.fillStyle='rgba(200,200,220,.85)';
    ctx.beginPath(); ctx.roundRect(W*.62,H*.55,W*.3,H*.18,W*.01); ctx.fill();
    ctx.strokeStyle='rgba(180,180,200,.5)'; ctx.lineWidth=1.5;
    ctx.strokeRect(W*.62,H*.55,W*.3,H*.18);
    // BADCASE2 茶几腿穿透地毯
    ctx.fillStyle='#806040';
    [[W*.63,H*.7],[W*.9,H*.7]].forEach(([lx,ly])=>{
      ctx.fillRect(lx,ly,W*.02,H*.08); // 腿穿进地毯
    });
    // 地毯（在茶几腿上面绘制，产生穿模错觉）
    ctx.fillStyle='rgba(180,140,100,.75)';
    ctx.beginPath(); ctx.roundRect(W*.55,H*.66,W*.38,H*.1,W*.01); ctx.fill();
    ctx.strokeStyle='rgba(160,120,80,.6)'; ctx.lineWidth=1.5;
    ctx.strokeRect(W*.55,H*.66,W*.38,H*.1);
    // 茶几腿穿透地毯仍可见
    ctx.fillStyle='rgba(128,96,64,.6)';
    ctx.fillRect(W*.63,H*.72,W*.02,H*.03);
    ctx.fillRect(W*.9,H*.72,W*.02,H*.03);
    _hintRing(ctx,W*.55,H*.7,W*.08,H*.05,'rgba(255,100,30,.35)',T);

    _watermark(ctx,W,H,'AI-GENERATED · InteriorGen-v2.5 · IMG_ID:I-6643');
  },

  /* ─── 关卡 9：舞蹈视频帧异常 ──────────────────────── */
  level9(ctx, W, H, T) {
    const MID=W*.5;
    // Frame1 背景（紫色）
    _bg(ctx,W,H,[[0,'#200835'],[1,'#130524']]);
    ctx.fillStyle='rgba(120,40,200,.1)';
    ctx.beginPath(); ctx.arc(W*.25,H*.5,W*.3,0,Math.PI*2); ctx.fill();
    // 舞台地板
    ctx.fillStyle='#1a0830'; ctx.fillRect(0,H*.75,MID,H*.25);
    // F1 舞者（正常）
    _drawDancerF9(ctx,W*.22,W,H,false,false,T);
    // F1 标签
    ctx.font=`bold ${Math.max(8,W*.013)}px 'Courier New',monospace`;
    ctx.fillStyle='rgba(180,80,255,.8)'; ctx.fillText('FRAME  01',W*.04,H*.08);

    // Frame2 背景（绿色突变 - BADCASE1）
    const bg2=ctx.createLinearGradient(MID,0,W,H);
    bg2.addColorStop(0,'#082008'); bg2.addColorStop(1,'#041004');
    ctx.fillStyle=bg2; ctx.fillRect(MID,0,W-MID,H);
    ctx.fillStyle='rgba(40,180,40,.1)';
    ctx.beginPath(); ctx.arc(W*.75,H*.5,W*.3,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#081808'; ctx.fillRect(MID,H*.75,W-MID,H*.25);
    // F2 舞者（异常）
    _drawDancerF9(ctx,W*.73,W,H,true,true,T);
    ctx.fillStyle='rgba(40,200,40,.8)'; ctx.fillText('FRAME  02',W*.54,H*.08);

    // BADCASE3 色彩溢出 — 服装金色向外蔓延（更明显的视觉效果）
    const dsx=W*.73, dsy=H*.42;
    const csGrd=ctx.createRadialGradient(dsx,dsy,0,dsx,dsy,W*.22);
    csGrd.addColorStop(0,'rgba(220,180,30,.65)'); csGrd.addColorStop(.35,'rgba(220,180,30,.28)'); csGrd.addColorStop(.7,'rgba(220,180,30,.08)'); csGrd.addColorStop(1,'rgba(220,180,30,0)');
    ctx.fillStyle=csGrd; ctx.fillRect(MID,H*.15,W-MID,H*.55);
    _hintRing(ctx,dsx,H*.3,W*.12,H*.12,'rgba(255,150,0,.3)',T);

    // 帧分界
    ctx.strokeStyle='rgba(255,255,255,.6)'; ctx.lineWidth=2; ctx.setLineDash([6,4]);
    ctx.beginPath(); ctx.moveTo(MID,0); ctx.lineTo(MID,H); ctx.stroke();
    ctx.setLineDash([]);
    if(!T){
      ctx.strokeStyle='rgba(255,50,100,.5)'; ctx.lineWidth=3;
      ctx.beginPath(); ctx.moveTo(MID,H*.35); ctx.lineTo(MID,H*.65); ctx.stroke();
      _hintRing(ctx,MID,H*.5,W*.06,H*.07,'rgba(255,50,100,.3)',false);
    }
    _watermark(ctx,W,H,'AI-GENERATED · DanceGen-v1.1 · VIDEO_ID:D-0042 · 30fps');
  },
};

/* ─── 辅助：关卡3 人物绘制 ──────────────────────────── */
function _drawPersonF3(ctx, cx, W, H, deformHead, wrongArm, T) {
  const skin='#d4a878', suit='#283848';
  ctx.fillStyle='#222c38'; ctx.fillRect(cx-W*.04,H*.68,W*.035,H*.27); ctx.fillRect(cx+W*.005,H*.68,W*.035,H*.27);
  ctx.fillStyle='#1a1010';
  ctx.beginPath(); ctx.roundRect(cx-W*.05,H*.92,W*.05,H*.03,2); ctx.fill();
  ctx.beginPath(); ctx.roundRect(cx+W*.002,H*.92,W*.05,H*.03,2); ctx.fill();
  ctx.fillStyle=suit;
  ctx.beginPath(); ctx.roundRect(cx-W*.065,H*.38,W*.13,H*.31,[5,5,0,0]); ctx.fill();
  ctx.fillStyle='#d8ddf0'; ctx.fillRect(cx-W*.012,H*.38,W*.024,H*.18);
  ctx.fillStyle='#900030';
  ctx.beginPath(); ctx.moveTo(cx,H*.40); ctx.lineTo(cx-W*.01,H*.47); ctx.lineTo(cx,H*.54); ctx.lineTo(cx+W*.01,H*.47); ctx.closePath(); ctx.fill();
  ctx.fillStyle=skin;
  ctx.save(); ctx.translate(cx-W*.065,H*.40); ctx.rotate(-.15); ctx.fillRect(-W*.02,0,W*.035,H*.24); ctx.restore();
  if(wrongArm){
    ctx.fillStyle=skin;
    ctx.save(); ctx.translate(cx+W*.065,H*.40); ctx.rotate(.15); ctx.fillRect(-W*.015,0,W*.03,H*.14); ctx.restore();
    ctx.save(); ctx.translate(cx+W*.082,H*.54); ctx.rotate(-1.9); ctx.fillRect(-W*.015,0,W*.03,H*.14); ctx.restore();
    _hintRing(ctx,cx+W*.082,H*.67,W*.06,H*.05,'rgba(0,200,255,.3)',T);
  } else {
    ctx.fillStyle=skin;
    ctx.save(); ctx.translate(cx+W*.065,H*.40); ctx.rotate(.18); ctx.fillRect(-W*.015,0,W*.03,H*.26); ctx.restore();
  }
  ctx.fillStyle=skin; ctx.fillRect(cx-W*.02,H*.30,W*.04,H*.09);
  const hs=deformHead?.65:1, hrx=W*.075*hs, hry=H*.095*hs, hcy=H*.22;
  ctx.fillStyle=skin;
  ctx.beginPath(); ctx.ellipse(cx,hcy,hrx,hry,0,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='#150600';
  ctx.beginPath(); ctx.ellipse(cx,hcy-hry*.6,hrx*.95,hry*.5,0,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='#180800';
  ctx.beginPath(); ctx.ellipse(cx-hrx*.3,hcy-hry*.05,hrx*.16,hry*.1,0,0,Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx+hrx*.3,hcy-hry*.05,hrx*.16,hry*.1,0,0,Math.PI*2); ctx.fill();
  ctx.strokeStyle='#8a4828'; ctx.lineWidth=1.5;
  ctx.beginPath(); ctx.moveTo(cx-hrx*.25,hcy+hry*.3); ctx.quadraticCurveTo(cx,hcy+hry*.42,cx+hrx*.25,hcy+hry*.3); ctx.stroke();
  if(deformHead) _hintRing(ctx,cx,hcy,hrx+W*.02,hry+H*.015,'rgba(255,100,30,.35)',T);
}

/* ─── 辅助：关卡6 人物绘制 ──────────────────────────── */
function _drawPersonP6(ctx, cx, W, H, badFace, badFeet, isRight) {
  const skin='#d4a878', suit=isRight?'#2a4060':'#402a20';
  // 腿
  ctx.fillStyle='#202830'; ctx.fillRect(cx-W*.04,H*.6,W*.032,H*.2); ctx.fillRect(cx+W*.01,H*.6,W*.032,H*.2);
  // 鞋
  ctx.fillStyle='#0a0808';
  if(badFeet){
    // 右人物脚悬空（BADCASE3）
    ctx.beginPath(); ctx.roundRect(cx-W*.05,H*.79,W*.05,H*.025,2); ctx.fill();
    ctx.beginPath(); ctx.roundRect(cx+W*.008,H*.79,W*.05,H*.025,2); ctx.fill();
    _hintRing(ctx,cx,H*.81,W*.06,H*.04,'rgba(192,64,255,.35)',_THUMB);
  } else {
    ctx.beginPath(); ctx.roundRect(cx-W*.05,H*.78,W*.05,H*.025,2); ctx.fill();
    ctx.beginPath(); ctx.roundRect(cx+W*.008,H*.78,W*.05,H*.025,2); ctx.fill();
  }
  // 身体
  ctx.fillStyle=suit;
  ctx.beginPath(); ctx.roundRect(cx-W*.065,H*.35,W*.13,H*.27,[5,5,0,0]); ctx.fill();
  ctx.fillStyle='#d8ddf0'; ctx.fillRect(cx-W*.01,H*.35,W*.02,H*.14);
  // 颈
  ctx.fillStyle=skin; ctx.fillRect(cx-W*.018,H*.27,W*.036,H*.09);
  // 头
  ctx.fillStyle=skin; ctx.beginPath(); ctx.ellipse(cx,H*.21,W*.07,H*.09,0,0,Math.PI*2); ctx.fill();
  // 发型
  ctx.fillStyle=isRight?'#1a0a40':'#0a0500';
  ctx.beginPath(); ctx.ellipse(cx,H*.14,W*.07,H*.048,0,0,Math.PI*2); ctx.fill();
  ctx.fillRect(cx-W*.07,H*.12,W*.14,H*.05);
  // 眼睛
  if(badFace){
    // 右眼位置低（BADCASE1 人脸崩坏）
    ctx.fillStyle='#180800'; ctx.beginPath(); ctx.ellipse(cx-W*.025,H*.20,W*.014,H*.01,0,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx+W*.028,H*.214,W*.018,H*.009,.3,0,Math.PI*2); ctx.fill(); // 偏低
    ctx.globalAlpha=.3; ctx.fillStyle='#5a3018';
    ctx.beginPath(); ctx.ellipse(cx+W*.028,H*.198,W*.014,H*.009,0,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=1;
    _hintRing(ctx,cx,H*.205,W*.055,H*.04,'rgba(255,30,80,.35)',_THUMB);
    // 嘴歪
    ctx.strokeStyle='#8a4828'; ctx.lineWidth=1.5; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(cx-W*.03,H*.236); ctx.quadraticCurveTo(cx,H*.252,cx+W*.045,H*.228); ctx.stroke();
  } else {
    ctx.fillStyle='#180800';
    ctx.beginPath(); ctx.ellipse(cx-W*.025,H*.20,W*.015,H*.01,0,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx+W*.025,H*.20,W*.015,H*.01,0,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle='#8a4828'; ctx.lineWidth=1.5; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(cx-W*.028,H*.232); ctx.quadraticCurveTo(cx,H*.244,cx+W*.028,H*.232); ctx.stroke();
  }
  // 手臂
  ctx.fillStyle=skin;
  ctx.save(); ctx.translate(cx-W*.065,H*.37); ctx.rotate(-.18); ctx.fillRect(-W*.018,0,W*.03,H*.22); ctx.restore();
  ctx.save(); ctx.translate(cx+W*.065,H*.37); ctx.rotate(.18); ctx.fillRect(-W*.018,0,W*.03,H*.22); ctx.restore();
}

/* ─── 辅助：关卡9 舞者绘制 ──────────────────────────── */
function _drawDancerF9(ctx, cx, W, H, wrongLeg, bigFoot, T) {
  const skin='#d4a878';
  // 服装（金色舞蹈服）
  ctx.fillStyle='#b88020';
  ctx.beginPath(); ctx.roundRect(cx-W*.05,H*.38,W*.1,H*.25,[W*.01,W*.01,0,0]); ctx.fill();
  // 裙/裤
  ctx.fillStyle='#c89030';
  ctx.beginPath(); ctx.moveTo(cx-W*.05,H*.62); ctx.lineTo(cx-W*.1,H*.78); ctx.lineTo(cx+W*.1,H*.78); ctx.lineTo(cx+W*.05,H*.62); ctx.closePath(); ctx.fill();
  // 腿
  ctx.fillStyle=skin;
  ctx.fillRect(cx-W*.035,H*.77,W*.025,H*.16);
  if(bigFoot){
    // 右脚异常拉长（BADCASE4 主体变形）
    ctx.fillRect(cx+W*.01,H*.77,W*.025,H*.22); // 异常长
    _hintRing(ctx,cx+W*.023,H*.88,W*.04,H*.08,'rgba(255,100,30,.35)',T);
  } else {
    ctx.fillRect(cx+W*.01,H*.77,W*.025,H*.16);
  }
  // 鞋
  ctx.fillStyle='#301010';
  ctx.beginPath(); ctx.roundRect(cx-W*.048,H*.92,W*.04,H*.022,1); ctx.fill();
  ctx.beginPath(); ctx.roundRect(cx+W*.008,bigFoot?H*.975:H*.92,W*.04,H*.022,1); ctx.fill();
  // 手臂
  ctx.fillStyle=skin;
  // 右臂正常举起
  ctx.save(); ctx.translate(cx+W*.05,H*.40); ctx.rotate(-.5);
  ctx.fillRect(-W*.015,0,W*.028,H*.2); ctx.restore();
  if(wrongLeg){
    // 左臂与上半身同侧扭转（BADCASE2 动作不自然）
    ctx.save(); ctx.translate(cx-W*.05,H*.40); ctx.rotate(2.0); // 不自然角度
    ctx.fillRect(-W*.015,0,W*.028,H*.2); ctx.restore();
    _hintRing(ctx,cx-W*.05,H*.6,W*.06,H*.07,'rgba(0,200,255,.35)',T);
  } else {
    ctx.save(); ctx.translate(cx-W*.05,H*.40); ctx.rotate(.6);
    ctx.fillRect(-W*.015,0,W*.028,H*.2); ctx.restore();
  }
  // 头
  ctx.fillStyle=skin; ctx.beginPath(); ctx.ellipse(cx,H*.29,W*.06,H*.08,0,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='#0a0410';
  ctx.beginPath(); ctx.ellipse(cx,H*.22,W*.058,H*.045,0,0,Math.PI*2); ctx.fill();
  ctx.fillRect(cx-W*.058,H*.2,W*.116,H*.05);
  ctx.fillStyle='#180800';
  ctx.beginPath(); ctx.ellipse(cx-W*.022,H*.285,W*.012,H*.01,0,0,Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx+W*.022,H*.285,W*.012,H*.01,0,0,Math.PI*2); ctx.fill();
  ctx.strokeStyle='#8a4828'; ctx.lineWidth=1.5; ctx.lineCap='round';
  ctx.beginPath(); ctx.moveTo(cx-W*.022,H*.32); ctx.quadraticCurveTo(cx,H*.33,cx+W*.022,H*.32); ctx.stroke();
}

/* ═══════════════════════════════════════════════════════════
   初始化
   ═══════════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  initCanvasClick();
  // 初始化难度按钮状态
  document.querySelectorAll('.diff-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.diff === currentDifficulty);
  });
});
