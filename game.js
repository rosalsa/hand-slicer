const canvas = document.getElementById('game-canvas');
const ctx    = canvas.getContext('2d');
const video  = document.getElementById('webcam');
const W = 640, H = 480, ORB_R = 30;

// State game 
let state       = 0;
let score       = 0;
let lives       = 5;
let highScore   = 0;
let targets     = [];
let particles   = [];
let floatTexts  = [];
let hoverTimes  = {};
let spawnAccum  = 0;
let lastTime    = 0;
let screenShake = 0;

// Posisi jari telunjuk
let allFingers    = [];
let lastLandmarks = [];

// Bintang latar
const bgStars = Array.from({ length: 50 }, () => ({
  x: Math.random() * W, y: Math.random() * H,
  r: Math.random() * 1.2 + 0.4, t: Math.random() * Math.PI * 2,
}));

//  AUDIO
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
const sfx = {};  // { nama: AudioBuffer }

async function loadSfx(name, url) {
  try {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    sfx[name]  = await audioCtx.decodeAudioData(buf);
  } catch(e) {
    console.warn('Gagal muat audio:', name, e);
  }
}

function playSfx(name) {
  if (!sfx[name]) return;
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const src = audioCtx.createBufferSource();
  src.buffer = sfx[name];
  src.connect(audioCtx.destination);
  src.start(0);
}

//  MEDIAPIPE SETUP
function setStatus(s, text) {
  document.getElementById('status-dot').className = 'dot-status ' + s;
  document.getElementById('status-text').textContent = text;
}

const mpHands = new Hands({
  locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${f}`
});

mpHands.setOptions({
  maxNumHands: 2,
  modelComplexity: 0,
  minDetectionConfidence: 0.6,
  minTrackingConfidence: 0.5,
  selfieMode: false,
});

// Callback: update allFingers setiap mediapipe selesai
mpHands.onResults(results => {
  lastLandmarks = results.multiHandLandmarks || [];
  allFingers    = [];
  for (const lms of lastLandmarks) {
    const lm = lms[8];
    allFingers.push({ x: (1 - lm.x) * W, y: lm.y * H });
  }
});

// Flag untuk cegah antrian frame menumpuk
let mpBusy = false;

//  INIT KAMERA
async function initCamera() {
  setStatus('loading', 'Meminta izin kamera...');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: 'user' },
      audio: false
    });
    video.srcObject = stream;
    await new Promise(res => { video.onloadedmetadata = res; });
    await video.play();

    setStatus('loading', 'Memuat model tangan...');
    await mpHands.initialize();

    hideOverlay();
    setStatus('ready', 'Kamera aktif');
  } catch (err) {
    setStatus('error', 'Kamera tidak bisa diakses');
    const overlay = document.getElementById('loading-overlay');
    if (overlay) {
      overlay.querySelector('.loading-text').textContent = 'KAMERA DITOLAK';
      overlay.querySelector('.loading-sub').textContent  = 'Izinkan kamera di browser lalu reload.';
      overlay.querySelector('.spinner').style.display    = 'none';
    }
    console.warn('Kamera gagal:', err);
  }
}

function hideOverlay() {
  const o = document.getElementById('loading-overlay');
  if (!o) return;
  o.style.transition = 'opacity 0.5s';
  o.style.opacity    = '0';
  setTimeout(() => o.remove(), 550);
}

//  UTILITAS
function dist(x1, y1, x2, y2) { 
  return Math.hypot(x2-x1, y2-y1);
}
function rand(a, b)            { return a + Math.random()*(b-a); }
function clamp(v, a, b)        { return Math.max(a, Math.min(b, v)); }

//  GAME LOGIC
function spawnWave() {
  const spd = clamp(1.5 + score*0.03 + Math.random()*1.2, 1, 7);
  const xG  = rand(ORB_R, W-ORB_R);
  targets.push({ x: xG, y: -ORB_R-10, type: 0, spd, pulse: 0 });
  let xR;
  do { xR = rand(ORB_R, W-ORB_R); } while (Math.abs(xR-xG) < 80);
  targets.push({ x: xR, y: -ORB_R-10, type: 1, spd: spd+rand(0.2,0.8), pulse: 0 });
}

function addParticles(x, y, color, n=14) {
  for (let i=0; i<n; i++) {
    const a = Math.random()*Math.PI*2, s = 2+Math.random()*5;
    particles.push({ x, y, vx: Math.cos(a)*s, vy: Math.sin(a)*s,
                     r: 3+Math.random()*4, color, life: 1 });
  }
}

function addFloat(x, y, text, color) {
  floatTexts.push({ x, y, text, color, life: 1, vy: -2.5 });
}

function updateHUD() {
  document.getElementById('h-score').textContent = score;
  document.getElementById('h-lives').textContent =
    '❤️'.repeat(lives) + '🖤'.repeat(Math.max(0, 5-lives));
  document.getElementById('h-best').textContent  = highScore;
}

//  DRAW HELPERS
const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [0,9],[9,10],[10,11],[11,12],
  [0,13],[13,14],[14,15],[15,16],
  [0,17],[17,18],[18,19],[19,20],
  [5,9],[9,13],[13,17]
];

function drawHandSkeleton() {
  for (const lms of lastLandmarks) {
    const pts = lms.map(lm => ({ x: (1-lm.x)*W, y: lm.y*H }));

    // Garis koneksi putih
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth   = 2;
    ctx.lineJoin    = 'round';
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();

    // Titik landmark hijau
    for (let i=0; i<pts.length; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 3.5, 0, Math.PI*2);
      ctx.fillStyle = '#00ff44';
      ctx.fill();
    }

    // Lingkaran penanda di ujung telunjuk
    const tip = pts[8];
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 15, 0, Math.PI*2);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth   = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 5, 0, Math.PI*2);
    ctx.fillStyle = 'white';
    ctx.fill();
    ctx.restore();
  }
}

function drawOrb(x, y, type, pulse) {
  const isG  = type===0;
  const col1 = isG ? '#ccffe8' : '#ffcccc';
  const col2 = isG ? '#00cc66' : '#cc1122';
  const glow = isG ? 'rgba(0,255,136,' : 'rgba(255,51,68,';
  const r    = ORB_R * (1 + Math.sin(pulse)*0.06);

  ctx.save();
  ctx.shadowBlur  = 28;
  ctx.shadowColor = glow+'0.7)';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI*2);
  const g = ctx.createRadialGradient(x-r*.3, y-r*.3, r*.1, x, y, r);
  g.addColorStop(0,   col1);
  g.addColorStop(0.6, col2);
  g.addColorStop(1,   isG ? '#004422' : '#440011');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowBlur  = 0;
  ctx.strokeStyle = glow+'0.5)';
  ctx.lineWidth   = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x-r*.28, y-r*.3, r*.28, r*.15, -.4, 0, Math.PI*2);
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  ctx.fill();
  ctx.restore();
}

function drawBtn(label, bx, by, bw, bh, key) {
  const hov = allFingers.some(f => f.x>=bx && f.x<=bx+bw && f.y>=by && f.y<=by+bh);

  if (hov) { if (!hoverTimes[key]) hoverTimes[key] = performance.now(); }
  else      { hoverTimes[key] = 0; }

  const prog = hov ? clamp((performance.now()-hoverTimes[key])/1500, 0, 1) : 0;

  ctx.save();
  ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 8);
  ctx.fillStyle   = hov ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.06)';
  ctx.fill();
  ctx.strokeStyle = hov ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.25)';
  ctx.lineWidth   = 1.5; ctx.stroke();

  if (prog > 0) {
    const perim = bw*2+bh*2;
    ctx.strokeStyle    = 'rgba(0,255,136,0.95)';
    ctx.lineWidth      = 3;
    ctx.setLineDash([perim]);
    ctx.lineDashOffset = perim*(1-prog);
    ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 8); ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.fillStyle='#fff'; ctx.font='600 17px Rajdhani,sans-serif';
  ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillText(label, bx+bw/2, by+bh/2);
  ctx.restore();
  return hov && prog >= 1;
}

function drawStars() {
  bgStars.forEach(s => {
    s.t += 0.005;
    ctx.fillStyle = `rgba(255,255,255,${0.1+0.08*Math.sin(s.t)})`;
    ctx.fillRect(s.x, s.y, s.r, s.r);
  });
}

//  MAIN LOOP
function loop(ts) {
  const dt = clamp((ts-lastTime)/16.67, 0.1, 3);
  lastTime = ts;

  // Kirim frame ke MediaPipe
  if (!mpBusy && video.readyState >= 2) {
    mpBusy = true;
    mpHands.send({ image: video }).finally(() => { mpBusy = false; });
  }

  ctx.save();
  ctx.translate(W, 0);
  ctx.scale(-1, 1);
  if (video.readyState >= 2) {
    ctx.drawImage(video, 0, 0, W, H);
  } else {
    ctx.fillStyle = '#07070f';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();

  // Overlay gelap
  ctx.fillStyle = 'rgba(5,5,18,0.42)';
  ctx.fillRect(0, 0, W, H);

  drawStars();

  // Skeleton tangan
  drawHandSkeleton();

  // Screen shake
  let sx=0, sy=0;
  if (screenShake > 0) {
    sx = (Math.random()-.5)*screenShake*5;
    sy = (Math.random()-.5)*screenShake*5;
    screenShake -= 0.7*dt;
    if (screenShake<0) screenShake=0;
  }
  ctx.save();
  ctx.translate(sx, sy);

  // Partikel
  for (let i=particles.length-1; i>=0; i--) {
    const p=particles[i];
    p.x+=p.vx*dt; p.y+=p.vy*dt; p.vy+=0.1*dt; p.life-=0.028*dt;
    if (p.life<=0) { particles.splice(i,1); continue; }
    ctx.globalAlpha=p.life;
    ctx.fillStyle=p.color;
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r*p.life,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=1;
  }

  // Teks mengambang
  for (let i=floatTexts.length-1; i>=0; i--) {
    const f=floatTexts[i];
    f.y+=f.vy*dt; f.life-=0.022*dt;
    if (f.life<=0) { floatTexts.splice(i,1); continue; }
    ctx.globalAlpha=f.life;
    ctx.fillStyle=f.color; ctx.shadowBlur=10; ctx.shadowColor=f.color;
    ctx.font='bold 24px Orbitron,monospace'; ctx.textAlign='center';
    ctx.fillText(f.text, f.x, f.y);
    ctx.shadowBlur=0; ctx.globalAlpha=1;
  }

  //  STATE: MENU
  if (state===0) {
    ctx.textAlign='center';
    ctx.font='900 40px Orbitron,monospace';
    ctx.fillStyle='rgba(0,255,136,0.95)';
    ctx.shadowBlur=28; ctx.shadowColor='rgba(0,255,136,0.5)';
    ctx.fillText('HAND SLICER', W/2, 95);
    ctx.shadowBlur=0;

    ctx.font='500 15px Rajdhani,sans-serif';
    ctx.fillStyle='rgba(255,255,255,0.6)';
    ctx.fillText('Camera Edition — Gunakan jari telunjukmu!', W/2, 125);

    if (highScore>0) {
      ctx.font='700 14px Orbitron,monospace';
      ctx.fillStyle='rgba(255,204,0,0.9)';
      ctx.fillText('REKOR: '+highScore, W/2, 152);
    }

    drawOrb(80,  340, 0, ts/400);
    drawOrb(560, 360, 1, ts/350);

    ctx.font='500 12px Rajdhani,sans-serif';
    ctx.fillStyle='rgba(255,255,255,0.3)';
    ctx.fillText('Arahkan jari ke tombol dan tahan 1.5 detik', W/2, 430);

    if (drawBtn('▶  MULAI BERMAIN', W/2-110, 200, 220, 56, 'start')) {
      playSfx('start');
      state=1; score=0; lives=5; targets=[]; hoverTimes={}; updateHUD();
    }
  }

  //  STATE: BERMAIN
  else if (state===1) {
    spawnAccum+=dt;
    if (spawnAccum > Math.max(5, 14-score*0.25)) { spawnAccum=0; spawnWave(); }

    for (let i=targets.length-1; i>=0; i--) {
      const t=targets[i];
      t.y+=t.spd*dt; t.pulse+=0.07*dt;
      drawOrb(t.x, t.y, t.type, t.pulse);

      let hit=false;
      for (const f of allFingers) {
        if (dist(f.x,f.y,t.x,t.y) < ORB_R+10) {
          if (t.type===0) {
            score++; addParticles(t.x,t.y,'#00ff88'); addFloat(t.x,t.y-24,'+1','#00ff88');
            playSfx('hijau');
          } else {
            lives--; screenShake=3; addParticles(t.x,t.y,'#ff3344',20); addFloat(t.x,t.y-24,'-1','#ff3344');
            playSfx('merah');
          }
          targets.splice(i,1); hit=true; updateHUD(); break;
        }
      }
      if (!hit && t.y > H+ORB_R) targets.splice(i,1);
    }

    if (lives<=0) {
      state=2;
      if (score>highScore) { highScore=score; updateHUD(); }
      hoverTimes={};
      playSfx('game_over');
    }

    ctx.font='500 12px Rajdhani,sans-serif'; ctx.textAlign='right';
    ctx.fillStyle='rgba(255,255,255,0.25)';
    ctx.fillText('LVL '+(Math.floor(score/5)+1), W-12, H-10);
  }

  //  STATE: GAME OVER
  else if (state===2) {
    ctx.textAlign='center';
    ctx.font='900 50px Orbitron,monospace';
    ctx.fillStyle='rgba(255,51,68,0.95)';
    ctx.shadowBlur=30; ctx.shadowColor='rgba(255,51,68,0.5)';
    ctx.fillText('GAME OVER', W/2, 115);
    ctx.shadowBlur=0;

    ctx.font='700 30px Orbitron,monospace'; ctx.fillStyle='rgba(255,255,255,0.9)';
    ctx.fillText(score, W/2, 165);
    ctx.font='500 13px Rajdhani,sans-serif'; ctx.fillStyle='rgba(255,255,255,0.4)';
    ctx.fillText('SKOR', W/2, 183);

    if (score>=highScore && score>0) {
      ctx.font='700 14px Orbitron,monospace'; ctx.fillStyle='rgba(255,204,0,0.9)';
      ctx.shadowBlur=12; ctx.shadowColor='rgba(255,204,0,0.5)';
      ctx.fillText('✦ NEW RECORD! ✦', W/2, 208);
      ctx.shadowBlur=0;
    }

    if (drawBtn('↺  MAIN LAGI', W/2-195, 245, 175, 52, 'retry')) {
      playSfx('start');
      state=1; score=0; lives=5; targets=[]; hoverTimes={}; updateHUD();
    }
    if (drawBtn('⌂  MENU', W/2+20, 245, 175, 52, 'menu')) {
      playSfx('start');
      state=0; hoverTimes={};
    }
  }

  ctx.restore();
  requestAnimationFrame(loop);
}

//  BOOT
document.addEventListener('DOMContentLoaded', () => {
  const wrap = document.getElementById('game-wrap');
  const overlay = document.createElement('div');
  overlay.id = 'loading-overlay';
  overlay.innerHTML = `
    <div class="spinner"></div>
    <div class="loading-text">MEMUAT KAMERA</div>
    <div class="loading-sub">Izinkan akses kamera saat browser meminta</div>`;
  wrap.appendChild(overlay);

  // Muat semua sound effect
  loadSfx('hijau',     'hijau.mp3');
  loadSfx('merah',     'merah.mp3');
  loadSfx('game_over', 'game_over.mp3');
  loadSfx('start',     'start_atau_ulang_menu.mp3');

  updateHUD();
  initCamera().then(() => {
    requestAnimationFrame(ts => { lastTime = ts; loop(ts); });
  });
});