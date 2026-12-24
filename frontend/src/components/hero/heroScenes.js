/**
 * The home hero's three live 3D scenes (CRM, network, marketing), sharing one
 * renderer. Loaded on demand by HomeHero, so three.js stays out of every other
 * page's download.
 *
 *   createHeroScenes(canvas, { start, portraits, still, onLabels, onFrame })
 *     show(i)            switch scene
 *     pointer(x, y)      cursor over the hero, -1..1 on both axes
 *     scroll(progress)   how far the hero has scrolled away, 0..1
 *     kick(speed)        a push from scrolling
 *     visible(on)        stop drawing while off screen
 *
 * With still() true (reduced motion) it draws one frame and holds it.
 */
import * as T from "three";

const C = { navy: 0x052c47, ink: 0x02131d, teal: 0x0e688a, sky: 0x52b4d6, gold: 0xf2b01e, white: 0xffffff, coral: 0xf0604d };
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, r, dt) => lerp(a, b, 1 - Math.exp(-r * dt));

export function createHeroScenes(canvas, o = {}) {
  const col = (h) => new T.Color(h);
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new T.Scene();
  const cam = new T.PerspectiveCamera(30, 1, 0.1, 80);
  const CZ = 16;

  // Studio lighting: an environment of soft boxes for reflections, plus one key light.
  (function () {
    const env = new T.Scene();
    env.add(new T.Mesh(new T.BoxGeometry(20, 20, 20), new T.MeshBasicMaterial({ color: col(0x8fa9b5), side: T.BackSide })));
    [[0, 9, 0, 9, .2, 9, 6], [-9, 2, 3, .2, 7, 5, 4], [9, 0, -3, .2, 9, 3, 3], [0, 1, 9, 8, 3, .2, 1.6]].forEach((b) => {
      const m = new T.Mesh(new T.BoxGeometry(b[3], b[4], b[5]), new T.MeshBasicMaterial({ color: new T.Color(b[6], b[6], b[6]) }));
      m.position.set(b[0], b[1], b[2]); env.add(m);
    });
    const pm = new T.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.03).texture;
  })();
  const key = new T.DirectionalLight(0xffffff, 3.9);
  key.position.set(-5, 11, 9); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03; key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 1, far: 34 });
  scene.add(key);

  const mat = (c, r, m, x) => new T.MeshStandardMaterial(Object.assign({ color: col(c), roughness: r, metalness: m || 0 }, x));
  const M4 = new T.Matrix4(), Q = new T.Quaternion(), V = new T.Vector3(), S = new T.Vector3(), W = new T.Vector3(), CC = new T.Color();
  const UP = new T.Vector3(0, 1, 0);
  // How close a point is to the cursor, 0..1. Each scene uses it to react.
  const near = (v, inp, r) => { W.copy(v).project(cam); return smooth(r, 0, Math.hypot((W.x - inp.nx) * cam.aspect, W.y - inp.ny)); };

  /* ───────── 1. CRM: people spiral through three rings and leave as gold ───────── */
  function crm() {
    const g = new T.Group(), spin = new T.Group(); g.add(spin); g.rotation.x = 0.3;
    const pts = [], N = 120, TURNS = 2.6;
    const rad = (y) => lerp(0.78, 3.15, Math.pow(clamp((y + 1.7) / 4.4, 0, 1), 1.25));
    for (let i = 0; i <= N; i++) {
      const k = i / N, y = lerp(2.7, -1.7, k), a = k * TURNS * Math.PI * 2 + 2.4, r = rad(y);
      pts.push(new T.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    const e = pts[N].clone(), p2 = pts[N - 1], dir = e.clone().sub(p2).normalize();
    // the exit ramp sweeps out towards the viewer
    pts.push(e.clone().addScaledVector(dir, .5), new T.Vector3(.3, -2.3, 2), new T.Vector3(1.9, -2.55, 2.9), new T.Vector3(3.9, -2.4, 2.4), new T.Vector3(6.6, -1.9, .4));
    const curve = new T.CatmullRomCurve3(pts, false, 'centripetal'); curve.arcLengthDivisions = 900;
    // ribbon track
    const SEG = 420, pos = [], idx = [];
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG, p = curve.getPointAt(u), t = curve.getTangentAt(u), s = new T.Vector3().crossVectors(t, UP).normalize();
      const hw = .3, th = .09;
      [[-hw, 0], [hw, 0], [hw, -th], [-hw, -th]].forEach((c) => pos.push(p.x + s.x * c[0], p.y + c[1], p.z + s.z * c[0]));
      if (i < SEG) for (let k = 0; k < 4; k++) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4; idx.push(a, b, a + 4, b, b + 4, a + 4); }
    }
    let tg = new T.BufferGeometry(); tg.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); tg.setIndex(idx);
    tg = tg.toNonIndexed(); tg.computeVertexNormals();
    const track = new T.Mesh(tg, mat(0xc9dfe9, .4, 0, { side: T.DoubleSide, envMapIntensity: .55 })); track.receiveShadow = track.castShadow = true; spin.add(track);
    // rings
    const rings = [[2.0, C.sky], [.15, C.teal], [-1.55, C.gold]].map((r, i) => {
      const m = new T.Mesh(new T.TorusGeometry(rad(r[0]) + .72, .13, 24, 110), mat(r[1], .16, i === 2 ? .85 : .15));
      m.rotation.x = Math.PI / 2; m.position.y = r[0]; m.castShadow = true; m.receiveShadow = true; spin.add(m); return m;
    });
    // people
    const prof = [[0, 0], [.2, 0], [.225, .03], [.215, .2], [.23, .34], [.2, .45], [.1, .5], [0, .51]].map((p) => new T.Vector2(p[0], p[1]));
    const COUNT = 58, bm = mat(0xffffff, .3, .05);
    const bodies = new T.InstancedMesh(new T.LatheGeometry(prof, 26), bm, COUNT), heads = new T.InstancedMesh(new T.SphereGeometry(.155, 22, 18), bm, COUNT);
    [bodies, heads].forEach((m) => { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; for (let i = 0; i < COUNT; i++) m.setColorAt(i, CC.set(0xffffff)); spin.add(m); });
    const tint = [C.navy, C.teal, C.coral, C.navy, C.sky, C.white, C.teal].map(col), gold = col(0xe8990a);
    const hop = new Float32Array(COUNT); let travel = 0, conv = .86;
    // where on the track the gold ring sits
    for (let i = 0; i < 500; i++) if (curve.getPointAt(i / 500).y < -1.5) { conv = i / 500; break; }
    return {
      g,
      update(t, dt, inp) {
        travel += dt * (.021 + Math.abs(inp.v) * .05) * (inp.v < -.05 ? -1 : 1);
        spin.rotation.y = inp.x * .5 + inp.s * 2.4 + Math.sin(t * .35) * .06;
        g.rotation.x = .3 + inp.y * .16; g.rotation.z = -.05 - inp.x * .04;
        g.updateMatrixWorld(true);
        rings.forEach((r, i) => { const b = 1 + Math.sin(t * 2.2 - i * 1.1) * .018 + Math.abs(inp.v) * .05; r.scale.set(b, b, 1); r.rotation.y = Math.sin(t * .8 + i) * .05 + inp.x * .08; });
        for (let i = 0; i < COUNT; i++) {
          const u = (((i / COUNT + travel) % 1) + 1) % 1;
          curve.getPointAt(u, V);
          const lift = near(spin.localToWorld(W.copy(V)).clone(), inp, .3);
          hop[i] = damp(hop[i], lift, 9, dt);
          const pop = Math.exp(-Math.pow((u - conv) * 60, 2));          // a jump at the moment of conversion
          const ends = smooth(0, .025, u) * smooth(1, .965, u);
          const sc = ends * (1.12 + hop[i] * .5 + pop * .5);
          V.y += Math.abs(Math.sin(t * 5 + i * 1.7)) * .035 + hop[i] * .5 + pop * .55;
          Q.setFromAxisAngle(UP, i + pop * 6); S.setScalar(Math.max(sc, .0001));
          bodies.setMatrixAt(i, M4.compose(V, Q, S));
          V.y += .63 * sc; heads.setMatrixAt(i, M4.compose(V, Q, S));
          CC.copy(tint[i % tint.length]).lerp(gold, smooth(conv - .012, conv + .004, u));
          bodies.setColorAt(i, CC); heads.setColorAt(i, CC);
        }
        [bodies, heads].forEach((m) => { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; });
        this.labels = rings.map((r) => W.set(-(rad(r.position.y) + .72) * .82, 0, (rad(r.position.y) + .72) * .57).add(V.set(0, r.position.y, 0)).applyMatrix4(g.matrixWorld).project(cam).clone());
      }
    };
  }

  /* ───────── 2. Network: a live rack floor that finds a fault and heals it ───────── */
  function network() {
    const g = new T.Group(), f = new T.Group(); g.add(f); g.rotation.x = .56; g.position.y = -.5;
    const floor = new T.Mesh(new T.BoxGeometry(9.6, .16, 8), mat(0x06283a, .6, .2, { envMapIntensity: .2 })); floor.position.y = -.1; floor.receiveShadow = true; f.add(floor);
    const grid = new T.GridHelper(9.6, 24, 0x3fa3c4, 0x2a7793); grid.scale.z = 8 / 9.6; grid.position.y = -.01; f.add(grid);
    const rackMat = mat(0x123c52, .35, .5, { envMapIntensity: .6 }), racks = [];
    const Hs = [1.5, 2.1, 1.3, 1.9, 1.6, 1.2, 1.8, 0, 1.4, 2.2, 1.7, 1.3, 1.6, 1.1, 1.9];
    for (let i = 0; i < 15; i++) {
      const x = (i % 5 - 2) * 1.75, z = (Math.floor(i / 5) - 1) * 2.25; if (!Hs[i]) continue;
      racks.push({ x, z, h: Hs[i], up: 0, i: racks.length });
    }
    const W0 = 1.02, D0 = 1.1;
    racks.forEach((r) => {
      r.o = new T.Group(); r.o.position.set(r.x, 0, r.z);
      const b = new T.Mesh(new T.BoxGeometry(W0, r.h, D0), rackMat); b.position.y = r.h / 2; b.castShadow = b.receiveShadow = true; r.o.add(b); f.add(r.o);
    });
    // drives and status lights, front and side
    const slots = [];
    racks.forEach((r) => { const n = Math.floor((r.h - .12) / .19); for (let k = 0; k < n; k++) { slots.push({ r, y: .16 + k * .19, k, side: 0 }); slots.push({ r, y: .16 + k * .19, k, side: 1 }); } });
    const bars = new T.InstancedMesh(new T.BoxGeometry(.86, .13, .04), mat(0x2a6a85, .28, .7), slots.length);
    const leds = new T.InstancedMesh(new T.BoxGeometry(.055, .055, .03), new T.MeshBasicMaterial({ toneMapped: false }), slots.length * 3);
    [bars, leds].forEach((m) => { m.frustumCulled = false; f.add(m); });
    const cT = col(0x6fe0ff), cG = col(C.gold), cR = col(0xff5a47), cD = col(0x0f4a61), cOK = col(0x7dffc0);
    for (let i = 0; i < slots.length * 3; i++) leds.setColorAt(i, cT);
    // the core
    const core = new T.Group(); core.position.set(0 + (7 % 5 - 2) * 1.75, 0, 0); f.add(core);
    const cb = new T.Mesh(new T.CylinderGeometry(.62, .74, .5, 48), mat(0x9cc7d8, .25, .4, { envMapIntensity: .7 })); cb.position.y = .25; cb.castShadow = true; core.add(cb);
    const orb = new T.Mesh(new T.IcosahedronGeometry(.52, 1), mat(C.gold, .18, .75, { flatShading: true, emissive: col(0x6b4300), emissiveIntensity: .7 })); orb.position.y = 2.5; orb.castShadow = true; core.add(orb);
    const halos = [0, 1, 2].map((i) => { const h = new T.Mesh(new T.TorusGeometry(.8 + i * .2, .022, 10, 90), new T.MeshBasicMaterial({ color: i === 1 ? cG : cT, toneMapped: false })); h.position.y = 2.5; core.add(h); return h; });
    const beam = new T.Mesh(new T.CylinderGeometry(.05, .05, 1.6, 12), new T.MeshBasicMaterial({ color: cT, toneMapped: false })); beam.position.y = 1.25; core.add(beam);
    const glow = new T.PointLight(0x7fdcff, 12, 9, 2); glow.position.copy(core.position).setY(2.6); f.add(glow);
    // cables from the core to every rack
    const cable = new T.MeshBasicMaterial({ color: col(0x2f9cc0), transparent: true, opacity: .75, toneMapped: false });
    racks.forEach((r) => {
      const a = new T.Vector3(core.position.x, 2.5, 0), b = new T.Vector3(r.x, r.h, r.z), m = a.clone().lerp(b, .5); m.y = 3.1 + a.distanceTo(b) * .16;
      r.c = new T.QuadraticBezierCurve3(a, m, b); f.add(new T.Mesh(new T.TubeGeometry(r.c, 30, .014, 6), cable));
    });
    const PK = 4, packs = new T.InstancedMesh(new T.SphereGeometry(.062, 12, 10), new T.MeshBasicMaterial({ toneMapped: false }), racks.length * PK);
    packs.frustumCulled = false; for (let i = 0; i < racks.length * PK; i++) packs.setColorAt(i, cT); f.add(packs);
    let phase = 0, bad = 2; const IDQ = new T.Quaternion(), SQ = new T.Quaternion().setFromAxisAngle(UP, Math.PI / 2);
    return {
      g, enter() { phase = 0; bad = [3, 9, 1, 8][Math.floor(Math.random() * 4)]; },
      update(t, dt, inp) {
        phase += dt;
        f.rotation.y = -.62 + inp.x * .38 + inp.s * 1.3 + Math.sin(t * .25) * .04; g.rotation.x = .56 + inp.y * .15;
        g.updateMatrixWorld(true);
        const fault = smooth(.9, 1.1, phase) * smooth(2.7, 2.5, phase), healed = smooth(2.5, 2.7, phase) * smooth(4.2, 3.4, phase);
        racks.forEach((r) => {
          f.localToWorld(V.set(r.x, r.h * .6, r.z)); r.up = damp(r.up, near(V.clone(), inp, .42), 7, dt);
          r.o.position.y = r.up * .55 + Math.sin(t * 1.3 + r.i) * .015 + (r.i === bad ? fault * Math.sin(t * 40) * .02 : 0);
        });
        slots.forEach((s, i) => {
          const r = s.r, y = s.y + r.o.position.y, q = s.side ? SQ : IDQ, sd = s.side ? 1 : 0;
          S.set(1, 1, 1); V.set(r.x + (sd ? W0 / 2 : 0), y, r.z + (sd ? 0 : D0 / 2)); bars.setMatrixAt(i, M4.compose(V, q, S));
          for (let k = 0; k < 3; k++) {
            const off = -.34 + k * .1; V.set(r.x + (sd ? W0 / 2 + .03 : off), y, r.z + (sd ? -off : D0 / 2 + .03));
            leds.setMatrixAt(i * 3 + k, M4.compose(V, q, S));
            const on = Math.sin(t * (3 + (i * 7 + k * 3) % 5) + i * 2.1 + k) > -.35 - Math.abs(inp.v);
            CC.copy(on ? cT : cD); if (r.up > .02) CC.lerp(cG, r.up);
            if (r.i === bad) { if (fault > 0) CC.lerp(cR, fault); if (healed > 0) CC.lerp(cOK, healed); }
            leds.setColorAt(i * 3 + k, CC);
          }
        });
        racks.forEach((r, i) => { for (let k = 0; k < PK; k++) {
          const hot = r.i === bad && phase > 1.2 && phase < 3.2, sp = hot ? 1.1 : .32;
          let u = (t * sp + inp.travel * .5 + k / PK + i * .137) % 1; u = u < 0 ? u + 1 : u; if ((i + k) % 3 === 0) u = 1 - u;
          r.c.getPoint(u, V); V.y += r.o.position.y * u; S.setScalar((hot ? 1.7 : 1) * smooth(0, .1, u) * smooth(1, .9, u) + .001);
          packs.setMatrixAt(i * PK + k, M4.compose(V, IDQ, S)); packs.setColorAt(i * PK + k, hot ? cOK : k % 2 ? cG : cT);
        } });
        [bars, leds, packs].forEach((m) => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
        orb.rotation.y = t * .7 + inp.travel * 3; orb.rotation.x = t * .3; orb.position.y = 2.5 + Math.sin(t * 1.6) * .06;
        halos.forEach((h, i) => { h.rotation.set(Math.PI / 2 + Math.sin(t * .9 + i * 2) * .5 + inp.y * .4, Math.cos(t * .7 + i * 2) * .5 + inp.x * .4, 0); });
      }
    };
  }

  /* ───────── 3. Marketing: people in front, one source fanning out to every channel ───────── */
  function marketing() {
    const g = new T.Group(), people = [];
    const P = [ // key, x, height, z, order
      { k: 'photographer', x: -2.3, h: 4.45, z: -1.1, w: 1064 / 1394 }, { k: 'announcer', x: 2.3, h: 4.35, z: -.7, w: 1130 / 1340 }, { k: 'presenter', x: -.1, h: 4.9, z: .5, w: 1126 / 1389 }];
    P.forEach((p, i) => {
      const m = new T.Mesh(new T.PlaneGeometry(p.h * p.w, p.h), new T.MeshBasicMaterial({ transparent: true, alphaTest: .4, toneMapped: false })); m.visible = false; m.renderOrder = 2 + i;
      const sh = new T.Mesh(m.geometry, new T.MeshBasicMaterial({ color: col(0x052c47), transparent: true, opacity: .38, alphaTest: .1, depthWrite: false })); sh.visible = false; sh.position.set(.16, -.12, -.12); m.add(sh);
      g.add(m); people.push(Object.assign(m, { p }));
      new T.TextureLoader().load(o.portraits[p.k], (tx) => {
        if (dead) { tx.dispose(); return; }
        tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = renderer.capabilities.getMaxAnisotropy(); tx.minFilter = T.LinearFilter; tx.generateMipmaps = false;
        m.material.map = tx; sh.material.map = tx;
        // the shadow is the portrait's outline in one flat colour
        sh.material.onBeforeCompile = (f) => { f.fragmentShader = f.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= texture2D(map, vMapUv).a;'); };
        m.material.needsUpdate = sh.material.needsUpdate = true; m.visible = sh.visible = true; api.poke();
      });
    });
    const ex = (s, d, b) => { const q = new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 5, curveSegments: 24 }); q.center(); return q; };
    const rr = (w, h, r) => { const s = new T.Shape(), x = -w / 2, y = -h / 2; s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; };
    const put = (grp, geo, m, x, y, z) => { const q = new T.Mesh(geo, m); q.position.set(x, y, z); q.castShadow = true; grp.add(q); return q; };
    const w = mat(0xffffff, .25), nv = mat(C.navy, .25), gd = mat(C.gold, .22, .1), co = mat(C.coral, .25), sk = mat(0x7fd0ea, .25);
    const icons = [
      () => { const q = new T.Group(); put(q, ex(rr(1.15, .8, .1), .14, .04), w, 0, 0, 0); const s = new T.Shape(); s.moveTo(-.5, .3); s.lineTo(0, -.12); s.lineTo(.5, .3); s.lineTo(.4, .33); s.lineTo(0, 0); s.lineTo(-.4, .33); put(q, ex(s, .03, .015), nv, 0, .08, .13); return q; },
      () => { const q = new T.Group(), s = new T.Shape(); s.moveTo(0, -.45); s.bezierCurveTo(-.75, .05, -.5, .55, -.2, .5); s.bezierCurveTo(-.08, .48, 0, .38, 0, .3); s.bezierCurveTo(0, .38, .08, .48, .2, .5); s.bezierCurveTo(.5, .55, .75, .05, 0, -.45); put(q, ex(s, .16, .09), co, 0, 0, 0); return q; },
      () => { const q = new T.Group(); put(q, ex(rr(.95, .95, .26), .16, .05), nv, 0, 0, 0); const s = new T.Shape(); s.moveTo(-.17, -.24); s.lineTo(.27, 0); s.lineTo(-.17, .24); put(q, ex(s, .05, .035), gd, .02, 0, .17); return q; },
      () => { const q = new T.Group(), s = rr(1.1, .74, .2); put(q, ex(s, .14, .05), gd, 0, .05, 0); const t = new T.Shape(); t.moveTo(-.3, -.25); t.lineTo(-.34, -.6); t.lineTo(.02, -.3); put(q, ex(t, .14, .03), gd, -.18, -.38, 0); [-.26, 0, .26].forEach((x) => put(q, new T.SphereGeometry(.075, 16, 12), nv, x, .05, .14)); return q; },
      () => { const q = new T.Group(); [.35, .6, .9].forEach((h, i) => put(q, ex(rr(.22, h, .05), .2, .03), [sk, w, gd][i], (i - 1) * .34, h / 2 - .45, 0)); return q; }];
    const ends = [[-3.7, 1.25, -.3], [-2.1, 2.65, -.6], [-.2, 1.6, -.9], [1.5, 2.65, -.5], [2.95, .95, .1]];
    const src = new T.Vector3(3.72, -1.5, -.95), cols = [0xffffff, C.coral, C.gold, 0x7fd0ea, 0xffffff];
    const paths = ends.map((e, i) => {
      const E = new T.Vector3(e[0], e[1], e[2]);
      const c = new T.CatmullRomCurve3([src, new T.Vector3(4.2 - i * .1, -.1 + (4 - i) * .24, -1.4), new T.Vector3(lerp(4, e[0], .26), Math.min(2.9, e[1] + .55), -1.9), new T.Vector3(lerp(4, e[0], .72), e[1] + (i % 2 ? -.45 : .6), -1.7), E]);
      const geo = new T.TubeGeometry(c, 150, .085, 14), m = new T.Mesh(geo, mat(cols[i], .22, .05)); m.castShadow = true; g.add(m);
      const ic = icons[i](); ic.position.copy(E); ic.scale.setScalar(.95); g.add(ic); return { m, ic, E, n: geo.index.count, up: 0 };
    });
    let grow = 0;
    return {
      g, enter() { grow = 0; },
      update(t, dt, inp, still) {
        grow = still ? 1.6 : Math.min(1.6, grow + dt * .85);
        g.rotation.y = inp.x * .1; g.rotation.x = -inp.y * .04;
        people.forEach((m, i) => {
          const p = m.p, d = .25 + (p.z + 1.1) * .3, bob = Math.max(0, Math.sin(t * (2 + i * .35) + i * 2)) * .07;
          m.position.set(p.x * (1 + inp.s * .3) + inp.x * d * 1.1, api.floorY * (1 - p.z / 16) + p.h / 2 - .3 + bob - inp.s * d * 1.1 + Math.abs(inp.v) * d * .15, p.z);
          m.rotation.z = Math.sin(t * 1.1 + i * 2) * .014 - inp.x * .035 * (i - 1) - inp.v * .06 * (i - 1); m.rotation.y = inp.x * .22;
        });
        paths.forEach((q, i) => {
          const k = smooth(0, 1, grow - i * .09); q.m.geometry.setDrawRange(0, Math.floor(q.n * k / 3) * 3);
          g.localToWorld(V.copy(q.E)); q.up = damp(q.up, near(V.clone(), inp, .4), 8, dt);
          const b = smooth(.75, 1, k) * (1 + Math.sin(clamp((k - .8) * 5, 0, 1) * Math.PI) * .25);
          q.ic.scale.setScalar(Math.max(.001, b * (.95 + q.up * .4)));
          q.ic.position.set(q.E.x, q.E.y + Math.sin(t * 1.5 + i * 1.3) * .05, q.E.z + .15 + q.up * .5);
          q.ic.rotation.set(-inp.y * .5 + Math.sin(t + i) * .1, inp.x * .7 + Math.sin(t * .8 + i * 2) * .25 + inp.v * 2, Math.sin(t * .9 + i) * .08);
        });
      }
    };
  }

  const api = { floorY: -4.28, poke() { dirty = true; } };
  let dirty = true, raf = 0, last = 0, t = 0, active = o.start || 0, dead = false, shown = true;
  const inp = { x: 0, y: 0, nx: 9, ny: 9, tx: 0, ty: 0, s: 0, ts: 0, v: 0, travel: 0 };
  const root = new T.Group(); scene.add(root);
  const sets = [crm(), network(), marketing()].map((s, i) => { const h = new T.Group(); h.add(s.g); root.add(h); return Object.assign(s, { h, p: i === active ? 1 : 0, from: -1 }); });
  const place = { x: 0, scale: 1, y: 0, wide: true };

  function resize() {
    const b = canvas.parentElement, w = b.clientWidth, h = b.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); cam.aspect = w / h; cam.position.set(0, 0, CZ); cam.updateProjectionMatrix();
    const hw = Math.tan(Math.PI / 12) * CZ * cam.aspect; place.wide = w >= 900;
    if (place.wide) { place.scale = clamp(hw / 8, .66, 1.12); place.x = hw - 4.35 * place.scale; place.y = 0; }
    else { place.scale = clamp(hw * 2 / 9.4, .42, .8); place.x = 0; place.y = .55; }
    api.floorY = place.wide ? -4.28 / place.scale : -3.3;
    dirty = true;
  }
  function draw(dt, still) {
    inp.x = still ? 0 : damp(inp.x, inp.tx, 4.5, dt); inp.y = still ? 0 : damp(inp.y, inp.ty, 4.5, dt);
    inp.s = still ? 0 : damp(inp.s, inp.ts, 7, dt); inp.v = still ? 0 : damp(inp.v, 0, 2.6, dt); inp.travel += inp.v * dt;
    cam.position.x = inp.x * .5; cam.position.y = -inp.y * .3 - inp.s * .4; cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    const yOff = [.0, -.35, 0], xOff = [-.2, -.05, .1], sc = [.98, .82, 1];
    sets.forEach((s, i) => {
      s.p = still ? (i === active ? 1 : 0) : damp(s.p, i === active ? 1 : 0, 5.2, dt);
      s.h.visible = s.p > .012; if (!s.h.visible) { s.from = -1; return; }
      const q = 1 - s.p, side = i === active ? -1 : 1;
      if (i === active && s.from < 0) s.from = 1;
      const off = i === active ? side * q * 10 : side * q * 11;
      s.h.position.set(place.x + xOff[i] * place.scale, place.y + yOff[i] * place.scale + off, 0);
      s.h.rotation.y = q * 1.1 * side; s.h.scale.setScalar(place.scale * (place.wide ? sc[i] : sc[i] * [.86, .86, .9][i]));
      s.h.updateMatrixWorld(true); s.update(t, dt, inp, still);
    });
    if (o.onLabels) o.onLabels(sets[0].labels, sets[0].h.visible && active === 0 ? smooth(.75, .97, sets[0].p) : 0);
    renderer.render(scene, cam);
  }
  function frame(now) {
    if (dead || !shown) return; raf = requestAnimationFrame(frame);
    const real = last ? Math.min(1, (now - last) / 1000) : 0, dt = Math.min(.05, real || .016); last = now;
    if (o.still && o.still()) { if (dirty) { dirty = false; t = 2; draw(.016, true); } return; }
    t += dt; draw(dt, false);
    if (o.onFrame) o.onFrame(real);
  }
  resize(); raf = requestAnimationFrame(frame);
  return {
    show(i) { if (i === active) return; active = i; if (sets[i].enter) sets[i].enter(); dirty = true; },
    pointer(x, y) { inp.tx = clamp(x, -1, 1); inp.ty = clamp(y, -1, 1); inp.nx = x; inp.ny = -y; },
    leave() { inp.tx = inp.ty = 0; inp.nx = inp.ny = 9; },
    scroll(s) { inp.ts = clamp(s, 0, 1); },
    kick(v) { inp.v = clamp(inp.v + v, -1.4, 1.4); },
    resize, poke: api.poke,
    visible(on) { if (on === shown) return; shown = on; cancelAnimationFrame(raf); if (on) { last = 0; dirty = true; raf = requestAnimationFrame(frame); } },
    destroy() {
      dead = true; cancelAnimationFrame(raf);
      scene.traverse((n) => { n.geometry?.dispose(); [n.material].flat().forEach((m) => { m?.map?.dispose(); m?.dispose(); }); });
      scene.environment?.dispose(); renderer.dispose();
    }
  };
}
