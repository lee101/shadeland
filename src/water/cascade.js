// Build a ribbon in metres. Heights are sampled across the stream as well as along it.
// On a sudden drop let the sheet run out from the lip before it meets the slope again.
export function cascade({ points, width }, ground, tide) {
  const cols = 12, rows = [], radius = width / 2;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const [x, z] = points[i], [a, b] = points[i - 1];
    lengths.push(lengths[i - 1] + Math.hypot(x - a, z - b));
  }
  const length = lengths[lengths.length - 1];
  if (length < 0.001) return [];
  const steps = Math.min(384, Math.max(4, Math.ceil(length / 0.16))), step = length / steps;
  const reach = Math.max(1, Math.round(radius * 0.5 / step));
  let edge = 1;
  for (let i = 0; i <= steps; i++) {
    const s = i * step;
    while (edge < lengths.length - 1 && lengths[edge] <= s) edge++;
    const [a, b] = points[edge - 1], [x, z] = points[edge];
    const t = (s - lengths[edge - 1]) / (lengths[edge] - lengths[edge - 1] || 1);
    rows.push({ x: a + (x - a) * t, z: b + (z - b) * t, heights: [], bed: [] });
  }
  const at = (i) => rows[Math.min(steps, Math.max(0, i))];
  const level = (x, z) => Math.max(ground(x, z) + 0.14, tide + 0.08);
  let phase = 0, speed = 1.6, drop = 0;
  const landings = [];
  rows.forEach((row, i) => {
    const prev = at(i - 1), a = at(i - reach), b = at(i + reach);
    const angle = Math.atan2(b.z - a.z, b.x - a.x);
    row.dx = Math.sin(angle);
    row.dz = -Math.cos(angle);
    const r = radius * (1 + 0.05 * Math.sin(i * step * 1.4) + 0.08 * Math.sin(i * step * 0.63));
    for (let j = 0; j <= cols; j++) {
      const side = (2 * j / cols - 1) * r;
      const x = row.x + row.dx * side, z = row.z + row.dz * side;
      const floor = level(x, z);
      // An arc over a ledge, not a decal glued to a nearly vertical wall.
      let h = floor;
      for (let k = 1; k <= Math.min(i, 24); k++) {
        const d = k * step;
        h = Math.max(h, at(i - k).bed[j] - 0.23 * d - 0.76 * d * d);
      }
      row.bed.push(floor);
      row.heights.push(h);
    }
    const mid = cols / 2, h = row.heights[mid], fall = prev.heights[mid] - h;
    const grade = Math.max(0, Math.min(1, fall / step));
    // Integrate travel time. A falling sheet picks up speed over the whole
    // drop and coasts a short way into the pool before the current slows.
    const distance = Math.hypot(step, fall);
    const next = Math.sqrt(Math.max(0, speed * speed + 16 * fall));
    const drag = Math.exp(-distance * (1.5 - 1.47 * grade));
    const velocity = Math.min(12, Math.max(1.6, 1.6 + (next - 1.6) * drag));
    if (i) phase += 2 * distance / (speed + velocity);
    speed = velocity;
    row.phase = phase;
    row.grade = (speed - 1.6) / 10.4;
    row.r = r;
    if (grade > 0.48) drop += fall;
    else {
      if (drop > 1.6 && landings.length < 6) landings.push({ row, drop });
      drop = 0;
    }
  });

  // Triangle strips separated by repeated vertices. After xyz: the four paint
  // coordinates, then for ribbon vertices only the upstream direction.
  const vertices = [];
  function strip(list) {
    if (vertices.length) vertices.push(vertices[vertices.length - 1], list[0]);
    vertices.push(...list);
  }
  function bank(i, j) {
    const row = rows[i], u = 2 * j / cols - 1, side = u * row.r;
    const time = row.phase + .1 * row.grade * (row.heights[cols / 2] - row.heights[j]);
    return [row.x + row.dx * side, row.heights[j], row.z + row.dz * side, u, time, row.grade, 0, row.dz, -row.dx];
  }
  for (let j = 0; j < cols; j++) {
    const list = [];
    for (let i = 0; i <= steps; i++) list.push(bank(i, j), bank(i, j + 1));
    strip(list);
  }
  function eddy(row, size, impact) {
    function point(u, v) {
      const drift = impact === 1 ? .32 : 0;
      const x = row.x + size * (u - drift * row.dz), z = row.z + size * (v + drift * row.dx);
      return [x, level(x, z) + 0.025, z, u, v, impact, 1];
    }
    for (let j = -6; j < 6; j++) {
      const list = [];
      for (let i = -6; i <= 6; i++) list.push(point(i / 6, j / 6), point(i / 6, (j + 1) / 6));
      strip(list);
    }
  }
  eddy(rows[0], radius * 1.25, 0);
  eddy(rows[steps], radius * 1.5, 0.4);
  if (drop > 1.6 && landings.length < 6) landings.push({ row: rows[steps], drop });
  for (const { row, drop } of landings) {
    eddy(row, radius * 1.95, 1);
    const scale = Math.min(width * 1.25, Math.sqrt(drop) * 1.6);
    const phase = Math.abs(row.x * 0.57 + row.z * 0.31) % 1;
    for (let i = 0; i < 112; i++) {
      const side = row.r * (2 * ((i * 0.618 + phase) % 1) - 1);
      const x = row.x + side * row.dx, z = row.z + side * row.dz;
      const y = level(x, z);
      strip([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([u, v]) => [x, y, z, u, v, scale, i + 2 + phase, row.dz, -row.dx]));
    }
  }
  return vertices;
}

export const spray = /* glsl */ `
vec3 toss(vec4 mark, float t, vec2 forward, vec3 right, vec3 up) {
  // Foam rolls out along the surface; beads leave the curtain in staggered fans.
  float id = mark.w, seed = fract(id * .75487), fan = sin(id * 2.4);
  bool foam = id < 25.;
  float age = fract(t * (foam ? .83 + seed * .57 : 1.15 + seed * .68) + id * .568);
  float arc = 4. * age * (1. - age);
  vec2 drift = forward * (.17 + seed * .58) + vec2(-forward.y, forward.x) * fan * .49;
  float apex = foam ? .045 + .14 * seed : .105 + .42 * seed * seed;
  vec3 p = vec3(drift.x * age, apex * arc, drift.y * age);
  float size = foam ? (.077 + .10 * age) : .008 + .015 * fract(id * .326);
  size *= smoothstep(0., .14, age) * (1. - smoothstep(.56, 1., age));
  vec2 q = mark.xy;
  if (!foam) {
    // Stretch the drop along its projected velocity, rounding it off at the apex.
    vec3 v = vec3(drift.x, 4. * apex * (1. - 2. * age), drift.y);
    vec2 screen = vec2(dot(v, right), dot(v, up));
    q += screen * dot(q, screen) * 1.15;
  }
  return mark.z * (p + size * (right * q.x + up * q.y));
}`;

export const wash = /* glsl */ `
float dabHash(vec2 p) {
  vec3 k = fract(p.xyx * vec3(.1031,.1030,.0973));
  k += dot(k, k.yzx + 33.33);
  return fract((k.x + k.y) * k.z);
}
float dab(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f *= f * (3. - 2. * f);
  return mix(mix(dabHash(i), dabHash(i+vec2(1,0)), f.x),
             mix(dabHash(i+vec2(0,1)), dabHash(i+1.), f.x), f.y);
}
vec4 cascadePaint(vec4 mark, float t) {
  vec3 white = vec3(.996,.985,.934), pale = vec3(.73,.89,.92);
  if (mark.w > 1.5) {
    vec2 p = mark.xy;
    float r = length(p);
    if (mark.w >= 25.) {
      float light = smoothstep(-.35,.27,dot(p,vec2(-.55,.83)) + .25);
      return vec4(mix(vec3(.56,.77,.84),white,light),1.-smoothstep(.68,.98,r));
    }
    float d = r + .46 * (dab(3.4*p + mark.w + t*.7)-.5);
    float lit = smoothstep(-.38,.08, p.y-.42*p.x+.2-d*.24);
    return vec4(mix(pale,white,lit),.74*(1.-smoothstep(.57,1.,d)));
  }
  if (mark.w > .5) {
    vec2 p = mark.xy;
    float r = length(p);
    float d = r + .14*(dab(p*4.+.4*t)-.5);
    float rings = sin(22.*d - t*7.);
    float lace = dab(12.*p + sin(.9*t));
    float foam = smoothstep(.65,1.04,rings+1.25*lace-.52);
    foam += mark.z*(1.-smoothstep(.26,.8,d+.43*(lace-.5)));
    vec3 c = mix(vec3(.24,.68,.68), pale, .31+.18*rings);
    return vec4(mix(c,white,min(1.,foam)),1.-smoothstep(.6,.98,d));
  }
  // Both washes and their broken highlights travel downstream. No frame noise.
  float u = mark.x, steep = mark.z, flow = mark.y - t;
  float bend = dab(vec2(3.*u,1.9*flow));
  float q = u + .083*(bend-.5) + .025*sin(5.*u + 3.*flow);
  float fine = 1.-smoothstep(.012,.069,fwidth(q));
  float fold = dab(vec2(5.*q,2.8*flow));
  float stroke = dab(vec2(14.*q,4.2*flow));
  float grain = dab(vec2(32.*q,6.5*flow));
  float body = .57*fold + .33*stroke + .1*bend;
  vec3 c = mix(vec3(.16,.49,.54),vec3(.43,.79,.78),smoothstep(.17,.72,body));
  c = mix(c, pale, clamp(.68*steep + .27*body,0.,1.));
  float broken = fine * (grain-.5);
  float foam = smoothstep(.60,.73,.64*stroke + .36*fold + .19*broken + .055*steep);
  float glint = smoothstep(.71,.82,grain+.26*(fold-.5)) * fine;
  float edge = abs(q) + .055*(stroke-.5);
  float fringe = smoothstep(.78,.93,edge+.22*(grain-.5)*fine);
  c += .11*broken;
  return vec4(mix(c,white,min(1.,foam+.79*glint+fringe)),1.-smoothstep(.91,1.,edge));
}`;
