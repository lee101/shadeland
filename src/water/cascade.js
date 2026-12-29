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
  let phase = 0, drop = 0;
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
    // Phase is travel time, not height: slow in the shallows, quick over a ledge.
    phase += Math.hypot(step, fall) / (1.5 + 4.8 * grade);
    row.phase = phase;
    row.grade = grade;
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
    return [row.x + row.dx * side, row.heights[j], row.z + row.dz * side, u, row.phase, row.grade, 0, row.dz, -row.dx];
  }
  for (let j = 0; j < cols; j++) {
    const list = [];
    for (let i = 0; i <= steps; i++) list.push(bank(i, j), bank(i, j + 1));
    strip(list);
  }
  function eddy(row, size, impact) {
    function point(u, v) {
      const x = row.x + size * u, z = row.z + size * v;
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
    eddy(row, radius * 1.65, 1);
    const scale = Math.min(width, Math.sqrt(drop) * 1.4);
    for (let i = 0; i < 44; i++) {
      const side = row.r * Math.sin(i * 17.7);
      const x = row.x + side * row.dx, z = row.z + side * row.dz;
      const y = level(x, z);
      strip([[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([u, v]) => [x, y, z, u, v, scale, i + 2]));
    }
  }
  return vertices;
}

export const spray = /* glsl */ `
vec3 toss(vec4 mark, float t, vec3 right, vec3 up) {
  float id = mark.w, seed = fract(id * .618034), life = fract(t * (1. + seed) + id * .37);
  float size = (id < 16. ? .15 : .022) * (1. - life * life);
  vec3 rise = vec3(sin(id * 3.9), 0., cos(id * 3.9)) * life * .36;
  rise.y = 4. * life * (1. - life) * (.07 + .34 * seed * seed);
  return mark.z * (rise + size * (right * mark.x + up * mark.y));
}`;

export const wash = /* glsl */ `
vec4 cascadePaint(vec4 mark, float t) {
  vec3 white = vec3(1., .988, .935), pale = vec3(.75, .9, .92);
  if (mark.w > 1.5) {
    float r = length(mark.xy);
    float puff = 1. - smoothstep(.62, 1., r);
    return vec4(mix(pale, white, .6 + .4 * mark.y), mark.w < 16. ? puff * .81 : step(r, .9));
  }
  if (mark.w > .5) {
    vec2 p = mark.xy;
    float r = length(p), a = atan(p.y, p.x + .0001);
    float chop = sin(9.*a + t*1.7) * .04 + sin(15.*a - t) * .024;
    float d = r + chop;
    float ripple = sin(31.*d - t*5. + sin(4.*a)) + .45*sin(7.*a + t);
    float foam = smoothstep(.74, 1.1, ripple) + mark.z * (1. - smoothstep(.3,.78,d));
    vec3 c = mix(vec3(.29,.71,.73), pale, .3 + .21*ripple);
    return vec4(mix(c, white, min(1., foam)), 1. - smoothstep(.63, .96, d));
  }
  float u = mark.x, v = mark.y, steep = mark.z;
  float q = u + .021*sin(v*7. + u*5.) + .011*sin(v*11. - t*3. + 3.*u);
  float flow = v - t;
  float brush = sin(17.*q + sin(q*9.)) + .62*sin(q*31. + flow*2.) + .28*sin(q*54.);
  float flashes = sin(flow*8. + q*5.) + sin(flow*13. - q*3.);
  float light = smoothstep(-.85, .93, brush + flashes*.33);
  vec3 c = mix(vec3(.23,.54,.58), vec3(.51,.79,.75), light);
  c = mix(c, pale, .43*steep + .08*flashes);
  float streak = smoothstep(1.04,1.24,brush + .32*flashes);
  float detail = 1. - smoothstep(.018,.066,fwidth(q));
  float fine = detail * smoothstep(.76,.98,sin(77.*q + 1.7*sin(q*12.) + flow*1.7));
  float fleck = smoothstep(.3,1.2,flashes + sin(q*37.));
  float hair = sin(q*144. + sin(16.*q) + flow*2.);
  c += detail * (.057*hair + .04*sin(q*93. - 2.*flow));
  float edge = abs(q) + .024*sin(v*19. - t*4.);
  float froth = max(streak, fine*(.24 + .76*fleck)) + smoothstep(.81,.94,edge);
  return vec4(mix(c, white, min(1.,froth)), 1. - smoothstep(.94,1.,edge));
}`;
