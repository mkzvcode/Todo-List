/** Procedural glyph rabbits on a shared grid, behind the dashboard. */
export function startRabbitField() {
  const canvas = document.querySelector('.rabbit-field');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const glyphs = ['%', '#', '8', '@', '+', ':', '*'];
  const random = (a, b) => a + Math.random() * (b - a);
  let width = 0, height = 0, cw = 9, ch = 13, rabbits = [], trails = [], frame = 0, previous = 0, visible = !document.hidden, elapsed = 0;
  function makeRabbit(scattered = true) {
    const scale = random(.7, 1.35);
    return { x: scattered ? random(0, width) : -150, y: random(.08, .95) * height, scale, speed: random(28, 54) * scale, phase: random(0, Math.PI * 2), pace: random(.7, 1.15), seed: Math.floor(random(0, 1000)), burst: 0, trailTimer: 0 };
  }
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth; height = window.innerHeight;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    cw = Math.max(6, Math.min(11, Math.round(width / 150))); ch = Math.round(cw * 1.3);
    const count = Math.max(2, Math.min(9, Math.floor(width * height / 160000)));
    rabbits = [];
    for (let i = 0; i < count; i++) {
      let best = makeRabbit(), bestDistance = -1;
      for (let attempt = 0; attempt < 36; attempt++) {
        const candidate = makeRabbit();
        const distance = rabbits.length ? Math.min(...rabbits.map(other => Math.hypot(candidate.x - other.x, candidate.y - other.y))) : Infinity;
        if (distance > bestDistance) { best = candidate; bestDistance = distance; }
      }
      rabbits.push(best);
    }
    trails = [];
    if (motion.matches) draw(0);
  }
  function shape(x, y, hop) {
    const ellipse = (cx, cy, rx, ry) => ((x-cx)/rx)**2 + ((y-cy)/ry)**2 < 1;
    const body = ellipse(-.08, .03, .31, .19) || ellipse(-.22, .08, .16, .15);
    const head = ellipse(.25, -.07, .13, .12);
    const ear1 = ellipse(.19-hop*.025, -.27, .05, .18);
    const ear2 = ellipse(.28-hop*.025, -.26, .04, .16);
    const tail = ellipse(-.4, -.04, .075, .075);
    const feet = ellipse(-.22-hop*.045, .21, .14, .055) || ellipse(.2+hop*.045, .19, .12, .05);
    return body || head || ear1 || ear2 || tail || feet;
  }
  function drawRabbit(r, t) {
    const span = 150 * r.scale;
    const phase = t * r.pace * 3 + r.phase;
    const hop = Math.max(0, Math.sin(phase));
    const lift = hop * span * .12;
    const left = Math.floor((r.x-span*.48)/cw), right = Math.ceil((r.x+span*.43)/cw);
    const top = Math.floor((r.y-lift-span*.48)/ch), bottom = Math.ceil((r.y-lift+span*.28)/ch);
    ctx.font = `600 ${Math.max(6, Math.round(ch*.68))}px Consolas, monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let gy=top; gy<=bottom; gy++) for (let gx=left; gx<=right; gx++) {
      const x = ((gx+.5)*cw-r.x)/span, y = ((gy+.5)*ch-r.y+lift)/span;
      if (!shape(x,y,hop)) continue;
      const lx = Math.round(x*24), ly = Math.round(y*24);
      const hash = Math.abs((lx*37 + ly*61 + r.seed*13) % 97);
      const shade = .33 + (hash % 9) * .045;
      const eye = Math.abs(x-.29)<cw/span*.65 && Math.abs(y+.1)<ch/span*.65;
      const tail = x < -.33 && y < .06;
      const edge = !shape(x+cw/span*.45,y,hop) || !shape(x,y+ch/span*.45,hop);
      const opacity = edge ? shade*.55 : shade;
      ctx.fillStyle = eye ? 'rgba(24,14,18,.85)' : tail ? `rgba(255,230,218,${opacity})` : `rgba(234,167,145,${opacity})`;
      ctx.fillRect(gx*cw+1,gy*ch+1,cw-1,ch-1);
      ctx.fillStyle = eye ? 'rgba(255,230,220,.85)' : `rgba(38,23,26,${.45 + (hash%4)*.08})`;
      ctx.fillText(eye ? '•' : glyphs[hash%glyphs.length],(gx+.5)*cw,(gy+.53)*ch);
    }
  }
  function draw(t) {
    ctx.clearRect(0,0,width,height);
    ctx.strokeStyle = 'rgba(164,176,207,.075)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for(let x=0;x<width;x+=cw){ctx.moveTo(x+.5,0);ctx.lineTo(x+.5,height)}
    for(let y=0;y<height;y+=ch){ctx.moveTo(0,y+.5);ctx.lineTo(width,y+.5)}
    ctx.stroke();
    trails.forEach(p => { ctx.fillStyle = `rgba(225,174,155,${p.life*.3})`; ctx.fillRect(Math.floor(p.x/cw)*cw+cw*.42,Math.floor(p.y/ch)*ch+ch*.45,Math.max(2,cw*.24),Math.max(2,cw*.24)); });
    rabbits.forEach(r => drawRabbit(r,t));
  }
  function tick(now) {
    if (!visible || motion.matches) { frame=0; return; }
    const dt = previous ? Math.min((now-previous)/1000,.05) : 0;
    previous=now; elapsed+=dt;
    rabbits.forEach((r, index) => {
      let pushY = 0, pushX = 0;
      for (let j = 0; j < rabbits.length; j++) {
        if (j === index) continue;
        const other = rabbits[j], dx = r.x - other.x, dy = r.y - other.y;
        const distance = Math.hypot(dx, dy) || 1;
        const spacing = 115 * (r.scale + other.scale);
        if (distance < spacing) {
          const force = (1 - distance / spacing) * 55;
          pushX += dx / distance * force;
          pushY += dy / distance * force;
        }
      }
      r.x += (r.speed + r.burst + pushX) * dt;
      r.y = Math.max(25, Math.min(height - 25, r.y + pushY * dt));
      r.burst*=Math.exp(-1.7*dt); r.trailTimer+=dt;
      if(r.trailTimer>.16){trails.push({x:r.x-45*r.scale,y:r.y+25*r.scale,life:1});r.trailTimer=0}
      if(r.x>width+180) Object.assign(r,makeRabbit(false));
    });
    trails.forEach(p=>{p.life-=dt*.35}); trails=trails.filter(p=>p.life>0);
    draw(elapsed); frame=requestAnimationFrame(tick);
  }
  function updateMotion() {
    if(frame) cancelAnimationFrame(frame);
    frame=0; previous=0;
    if(motion.matches) draw(0); else if(visible) frame=requestAnimationFrame(tick);
  }
  window.addEventListener('resize',resize,{passive:true});
  document.addEventListener('visibilitychange',()=>{visible=!document.hidden;updateMotion()});
  if(motion.addEventListener) motion.addEventListener('change',updateMotion); else if(motion.addListener) motion.addListener(updateMotion);
  document.addEventListener('pointerdown',event=>{
    if(motion.matches || !(event.target instanceof Element) || event.target.closest('button,a,input,.card,nav')) return;
    rabbits.forEach(r=>{if(Math.hypot(r.x-event.clientX,r.y-event.clientY)<200) r.burst=160});
  });
  resize(); updateMotion();
}
