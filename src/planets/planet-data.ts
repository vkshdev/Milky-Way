export interface CompositionSegment {
  label: string;
  percent: number;
  color: string;
}

export interface InspectorMetric {
  label: string;
  value: string;
}

export interface CelestialBodyData {
  key: string;
  meshName: string;
  title: string;
  subtitle: string;
  compareLeftLabel: string;
  compareLeftKey: string;
  compareLeftRatio: number; // visual relative ratio clamped thoughtfully inside CSS
  compareRightLabel: string;
  compareRightKey: string;
  compareRightRatio: number;
  metrics: [InspectorMetric, InspectorMetric, InspectorMetric, InspectorMetric];
  composition: [CompositionSegment, CompositionSegment];
  caption: string;
  axialTiltDeg: number;
  dotGradient: string;
  scalePill: string;
  hasRing?: boolean;
  ringColor?: string;
}

export const BODY_ORDER: readonly string[] = [
  "mercury",
  "venus",
  "earth",
  "mars",
  "jupiter",
  "saturn",
  "uranus",
  "neptune",
  "pluto",
  "sun"
];

export const CELESTIAL_DATABASE: Record<string, CelestialBodyData> = {
  sun: {
    key: "sun",
    meshName: "Sun",
    title: "SOLAR SYSTEM",
    subtitle: "8 PLANETS • DWARF PLANETS • MORE",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.34,
    compareRightLabel: "SUN\n(109×)",
    compareRightKey: "sun",
    compareRightRatio: 0.94,
    metrics: [
      { label: "DIAMETER", value: "1.39M km" },
      { label: "SURFACE TEMP", value: "5,778 K" },
      { label: "AGE", value: "4.57 BY" },
      { label: "TYPE", value: "G2V" }
    ],
    composition: [
      { label: "HYDROGEN 71%", percent: 71, color: "#4f9cf9" },
      { label: "HELIUM 27%", percent: 27, color: "#434c5c" }
    ],
    caption: "Our star — a yellow dwarf, powering the Solar System.",
    axialTiltDeg: 7.25,
    dotGradient: "radial-gradient(circle at 38% 35%, #fff6c2 0%, #ffb42b 45%, #c9580e 88%, #4d1902 100%)",
    scalePill: "SCALE: SOLAR SYSTEM (AU) | 26,740 LY TO SGR A*"
  },
  mercury: {
    key: "mercury",
    meshName: "Mercury",
    title: "MERCURY",
    subtitle: "TERRESTRIAL PLANET • I",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.72,
    compareRightLabel: "MERCURY\n(0.38×)",
    compareRightKey: "mercury",
    compareRightRatio: 0.36,
    metrics: [
      { label: "DISTANCE", value: "0.39 AU" },
      { label: "ORBITAL PERIOD", value: "88 D" },
      { label: "MOONS", value: "0" },
      { label: "SURFACE TEMP", value: "167°C" }
    ],
    composition: [
      { label: "Fe CORE 85%", percent: 85, color: "#9ba3b0" },
      { label: "SILICATE 15%", percent: 15, color: "#68625d" }
    ],
    caption: "Scorched, cratered rocky world orbiting closest to the Sun.",
    axialTiltDeg: 0.03,
    dotGradient: "radial-gradient(circle at 32% 30%, #d4ccc4 0%, #8f847c 55%, #3d3632 100%)",
    scalePill: "SCALE: MERCURY ORBIT | 0.39 AU"
  },
  venus: {
    key: "venus",
    meshName: "Venus",
    title: "VENUS",
    subtitle: "TERRESTRIAL PLANET • II",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.72,
    compareRightLabel: "VENUS\n(0.95×)",
    compareRightKey: "venus",
    compareRightRatio: 0.69,
    metrics: [
      { label: "DISTANCE", value: "0.72 AU" },
      { label: "ORBITAL PERIOD", value: "225 D" },
      { label: "MOONS", value: "0" },
      { label: "SURFACE TEMP", value: "464°C" }
    ],
    composition: [
      { label: "CO₂ 96.5%", percent: 96, color: "#d6ab69" },
      { label: "N₂ 3.5%", percent: 4, color: "#6a7991" }
    ],
    caption: "Shrouded in thick golden clouds with a runaway greenhouse.",
    axialTiltDeg: 177.4,
    dotGradient: "radial-gradient(circle at 32% 30%, #f7deb3 0%, #c9975a 58%, #5b3c20 100%)",
    scalePill: "SCALE: VENUS ORBIT | 0.72 AU"
  },
  earth: {
    key: "earth",
    meshName: "Earth",
    title: "EARTH",
    subtitle: "TERRESTRIAL PLANET",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.56,
    compareRightLabel: "MOON\n(0.27×)",
    compareRightKey: "moon",
    compareRightRatio: 0.72,
    metrics: [
      { label: "DISTANCE", value: "1.00 AU" },
      { label: "SURFACE TEMP", value: "15°C" },
      { label: "MOONS", value: "1" },
      { label: "ATMOSPHERE", value: "N₂ 78% / O₂ 21%" }
    ],
    composition: [
      { label: "N₂ 78%", percent: 78, color: "#5aa9f5" },
      { label: "O₂ 21%", percent: 21, color: "#3b4759" }
    ],
    caption: "Our home world, a vibrant blue planet.",
    axialTiltDeg: 23.4,
    dotGradient: "radial-gradient(circle at 32% 32%, #8ed1ff 0%, #2468b8 48%, #1e6138 66%, #0c1d38 100%)",
    scalePill: "SCALE: EARTH-MOON SYSTEM | 1.00 AU"
  },
  mars: {
    key: "mars",
    meshName: "Mars",
    title: "MARS",
    subtitle: "TERRESTRIAL PLANET • IV",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.72,
    compareRightLabel: "MARS\n(0.53×)",
    compareRightKey: "mars",
    compareRightRatio: 0.44,
    metrics: [
      { label: "DISTANCE", value: "1.52 AU" },
      { label: "ORBITAL PERIOD", value: "687 D" },
      { label: "MOONS", value: "2" },
      { label: "SURFACE TEMP", value: "-65°C" }
    ],
    composition: [
      { label: "CO₂ 95%", percent: 95, color: "#cc6c47" },
      { label: "N₂ 2.8%", percent: 5, color: "#5e6a7e" }
    ],
    caption: "Dusty crimson desert hosting Olympus Mons & polar ice caps.",
    axialTiltDeg: 25.2,
    dotGradient: "radial-gradient(circle at 32% 30%, #e5936a 0%, #b04b2d 55%, #4a1c10 100%)",
    scalePill: "SCALE: MARS ORBIT | 1.52 AU"
  },
  jupiter: {
    key: "jupiter",
    meshName: "Jupiter",
    title: "JUPITER",
    subtitle: "GAS GIANT • PLANET V",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.34,
    compareRightLabel: "JUPITER\n(11.2×)",
    compareRightKey: "jupiter",
    compareRightRatio: 0.94,
    metrics: [
      { label: "DISTANCE", value: "5.20 AU" },
      { label: "ORBITAL PERIOD", value: "11.9 YR" },
      { label: "MOONS", value: "95" },
      { label: "CLOUD TEMP", value: "-110°C" }
    ],
    composition: [
      { label: "H₂ 90%", percent: 90, color: "#d6a472" },
      { label: "He 10%", percent: 10, color: "#687a96" }
    ],
    caption: "Colossal banded gas giant ruled by the Great Red Spot.",
    axialTiltDeg: 3.1,
    dotGradient: "linear-gradient(165deg, #efe0c9 0%, #bd7d4f 28%, #ebd5b8 50%, #9b5d3b 76%, #593927 100%)",
    scalePill: "SCALE: JUPITER SYSTEM | 5.20 AU"
  },
  saturn: {
    key: "saturn",
    meshName: "Saturn",
    title: "SATURN",
    subtitle: "GAS GIANT • PLANET VI",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.42,
    compareRightLabel: "SATURN (9.5×)",
    compareRightKey: "saturn",
    compareRightRatio: 0.92,
    metrics: [
      { label: "DISTANCE", value: "9.54 AU" },
      { label: "ORBITAL PERIOD", value: "29.5 YR" },
      { label: "MOONS", value: "146" },
      { label: "SURFACE TEMP", value: "-139°C" }
    ],
    composition: [
      { label: "H₂ 96%", percent: 96, color: "#5aa9f5" },
      { label: "He 3%", percent: 4, color: "#d8a863" }
    ],
    caption: "Low-density ice & gas world with iconic icy ring bands.",
    axialTiltDeg: 26.7,
    dotGradient: "radial-gradient(circle at 35% 32%, #faecc8 0%, #cfb07c 56%, #6e573a 100%)",
    scalePill: "SCALE: SOLAR SYSTEM (AU) | 26,740 LY TO SGR A*",
    hasRing: true,
    ringColor: "rgba(235, 217, 178, 0.85)"
  },
  uranus: {
    key: "uranus",
    meshName: "Uranus",
    title: "URANUS",
    subtitle: "ICE GIANT • PLANET VII",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.46,
    compareRightLabel: "URANUS\n(4.0×)",
    compareRightKey: "uranus",
    compareRightRatio: 0.78,
    metrics: [
      { label: "DISTANCE", value: "19.2 AU" },
      { label: "ORBITAL PERIOD", value: "84 YR" },
      { label: "MOONS", value: "28" },
      { label: "CLOUD TEMP", value: "-195°C" }
    ],
    composition: [
      { label: "H₂ 83%", percent: 83, color: "#68cfe0" },
      { label: "He 15%", percent: 17, color: "#3d5e7a" }
    ],
    caption: "Pale cyan ice giant rolling sideways with faint rings.",
    axialTiltDeg: 97.8,
    dotGradient: "radial-gradient(circle at 34% 32%, #cef8ff 0%, #6ac2d4 58%, #2d6275 100%)",
    scalePill: "SCALE: URANUS ORBIT | 19.2 AU",
    hasRing: true,
    ringColor: "rgba(180, 232, 244, 0.65)"
  },
  neptune: {
    key: "neptune",
    meshName: "Neptune",
    title: "NEPTUNE",
    subtitle: "ICE GIANT • PLANET VIII",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.46,
    compareRightLabel: "NEPTUNE\n(3.9×)",
    compareRightKey: "neptune",
    compareRightRatio: 0.76,
    metrics: [
      { label: "DISTANCE", value: "30.1 AU" },
      { label: "ORBITAL PERIOD", value: "165 YR" },
      { label: "MOONS", value: "16" },
      { label: "CLOUD TEMP", value: "-201°C" }
    ],
    composition: [
      { label: "H₂ 80%", percent: 80, color: "#4c7eff" },
      { label: "He 19%", percent: 20, color: "#354a78" }
    ],
    caption: "Deep azure ice world lashed by supersonic methane winds.",
    axialTiltDeg: 28.3,
    dotGradient: "radial-gradient(circle at 32% 30%, #7da4ff 0%, #2450cc 56%, #0c1f5c 100%)",
    scalePill: "SCALE: NEPTUNE ORBIT | 30.1 AU"
  },
  sgrA: {
    key: "sgrA",
    meshName: "SgrA",
    title: "SAGITTARIUS A*",
    subtitle: "SUPERMASSIVE BLACK HOLE",
    compareLeftLabel: "SOL\nORBIT",
    compareLeftKey: "sun",
    compareLeftRatio: 0.42,
    compareRightLabel: "EVENT\nHORIZON",
    compareRightKey: "sgrA",
    compareRightRatio: 0.85,
    metrics: [
      { label: "MASS", value: "4.15M M☉" },
      { label: "DISTANCE", value: "26,740 LY" },
      { label: "HORIZON", value: "24M km" },
      { label: "TYPE", value: "KERR SMBH" }
    ],
    composition: [
      { label: "PLASMA 88%", percent: 88, color: "#f5ad42" },
      { label: "RELATIVISTIC 12%", percent: 12, color: "#454a5c" }
    ],
    caption: "Relativistic anchor warping light at the Milky Way core.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 50% 50%, #000000 38%, #ffcf6e 56%, #e07b28 76%, #1c0b02 100%)",
    scalePill: "SCALE: GALACTIC CORE | 0.00 KPC (SGR A*)"
  },
  pluto: {
    key: "pluto",
    meshName: "Pluto",
    title: "PLUTO",
    subtitle: "DWARF PLANET • KUIPER BELT",
    compareLeftLabel: "EARTH",
    compareLeftKey: "earth",
    compareLeftRatio: 0.72,
    compareRightLabel: "PLUTO\n(0.18×)",
    compareRightKey: "pluto",
    compareRightRatio: 0.28,
    metrics: [
      { label: "DISTANCE", value: "39.5 AU" },
      { label: "ORBITAL PERIOD", value: "248 YR" },
      { label: "MOONS", value: "5" },
      { label: "SURFACE TEMP", value: "-229°C" }
    ],
    composition: [
      { label: "ROCK CORE 70%", percent: 70, color: "#9c8576" },
      { label: "N₂ / ICE 30%", percent: 30, color: "#b6cbe0" }
    ],
    caption: "Icy dwarf world in the outer Kuiper Belt paired with Charon.",
    axialTiltDeg: 119.6,
    dotGradient: "radial-gradient(circle at 35% 32%, #efe1d2 0%, #b5927c 58%, #4b3830 100%)",
    scalePill: "SCALE: PLUTO & KUIPER BELT | 39.5 AU"
  },
  "belt-inner": {
    key: "belt-inner",
    meshName: "MainAsteroidBelt",
    title: "INNER ASTEROID BELT",
    subtitle: "MAIN BELT • MARS – JUPITER",
    compareLeftLabel: "CERES\n(LARGEST)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.34,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "SPAN", value: "2.2–3.3 AU" },
      { label: "EST. OBJECTS", value: "1M+ (>1 km)" },
      { label: "LARGEST BODY", value: "CERES" },
      { label: "TOTAL MASS", value: "3% MOON" }
    ],
    composition: [
      { label: "SILICATE 75%", percent: 75, color: "#a8937c" },
      { label: "CARBON / Fe 25%", percent: 25, color: "#525866" }
    ],
    caption: "Rocky debris ring orbiting between Mars and Jupiter.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 40% 35%, #c8b29b 0%, #7d6b58 60%, #2a241e 100%)",
    scalePill: "SCALE: INNER ASTEROID BELT | 2.2–3.3 AU"
  },
  "belt-outer": {
    key: "belt-outer",
    meshName: "KuiperBelt",
    title: "OUTER ASTEROID BELT",
    subtitle: "KUIPER BELT • BEYOND NEPTUNE",
    compareLeftLabel: "PLUTO\n(MAJOR)",
    compareLeftKey: "pluto",
    compareLeftRatio: 0.34,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "SPAN", value: "30–50 AU" },
      { label: "OBJECTS", value: "100K+ (>100 km)" },
      { label: "LARGEST", value: "PLUTO / ERIS" },
      { label: "TEMP", value: "~-225°C" }
    ],
    composition: [
      { label: "WATER / CH₄ ICE 78%", percent: 78, color: "#8fb6d9" },
      { label: "ROCK 22%", percent: 22, color: "#5b6472" }
    ],
    caption: "Vast outer ring of icy bodies & dwarf planets past Neptune.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 40% 35%, #cfe2f5 0%, #6f8da8 62%, #24303e 100%)",
    scalePill: "SCALE: OUTER KUIPER BELT | 30–50 AU"
  },
  "comet-halley": {
    key: "comet-halley",
    meshName: "Comet_Halley",
    title: "HALLEY'S COMET",
    subtitle: "SHORT-PERIOD COMET • 1P/HALLEY",
    compareLeftLabel: "NUCLEUS\n(11 km)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.28,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "PERIOD", value: "75.3 YR" },
      { label: "PERIHELION", value: "0.59 AU" },
      { label: "APHELION", value: "35.1 AU" },
      { label: "NUCLEUS", value: "15×8 km" }
    ],
    composition: [
      { label: "WATER ICE 80%", percent: 80, color: "#78c8ff" },
      { label: "CO / DUST 20%", percent: 20, color: "#e6cfa8" }
    ],
    caption: "Iconic comet whose glowing cyan ion tail points away from the Sun.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 35% 40%, #e8f7ff 0%, #78c8ff 52%, #1b3658 100%)",
    scalePill: "SCALE: COMET 1P/HALLEY ORBIT"
  },
  "comet-hale-bopp": {
    key: "comet-hale-bopp",
    meshName: "Comet_Hale-Bopp",
    title: "HALE-BOPP",
    subtitle: "LONG-PERIOD COMET • C/1995 O1",
    compareLeftLabel: "NUCLEUS\n(60 km)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.34,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "PERIOD", value: "2,533 YR" },
      { label: "PERIHELION", value: "0.91 AU" },
      { label: "APHELION", value: "370 AU" },
      { label: "NUCLEUS", value: "~60 km" }
    ],
    composition: [
      { label: "ICE 76%", percent: 76, color: "#8ed8ff" },
      { label: "SILICATE DUST 24%", percent: 24, color: "#f2d8ae" }
    ],
    caption: "Great comet renowned for bright twin blue ion and golden dust tails.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 35% 40%, #fff6e0 0%, #8ed8ff 50%, #2a3454 100%)",
    scalePill: "SCALE: COMET HALE-BOPP ORBIT"
  },
  "comet-encke": {
    key: "comet-encke",
    meshName: "Comet_Encke",
    title: "COMET ENCKE",
    subtitle: "SHORT-PERIOD COMET • 2P/ENCKE",
    compareLeftLabel: "NUCLEUS\n(4.8 km)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.24,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "PERIOD", value: "3.3 YR" },
      { label: "PERIHELION", value: "0.34 AU" },
      { label: "APHELION", value: "4.09 AU" },
      { label: "NUCLEUS", value: "4.8 km" }
    ],
    composition: [
      { label: "ICE 72%", percent: 72, color: "#9ee2ff" },
      { label: "DUST 28%", percent: 28, color: "#d6c5a7" }
    ],
    caption: "Shortest-period known bright comet inside Jupiter's orbit.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 35% 40%, #f0fbff 0%, #9ee2ff 55%, #1d354f 100%)",
    scalePill: "SCALE: COMET 2P/ENCKE ORBIT"
  },
  ceres: {
    key: "ceres",
    meshName: "Body_Ceres",
    title: "CERES",
    subtitle: "DWARF PLANET • MAIN BELT",
    compareLeftLabel: "CERES\n(0.07×)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.22,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "DISTANCE", value: "2.77 AU" },
      { label: "ORBITAL PERIOD", value: "4.6 YR" },
      { label: "DIAMETER", value: "939 km" },
      { label: "SURFACE TEMP", value: "-105°C" }
    ],
    composition: [
      { label: "SILICATE ROCK 72%", percent: 72, color: "#918c86" },
      { label: "WATER ICE 28%", percent: 28, color: "#b6cee0" }
    ],
    caption: "Largest object in the Main Asteroid Belt, marked by bright Occator salt spots.",
    axialTiltDeg: 4,
    dotGradient: "radial-gradient(circle at 35% 32%, #e6eaef 0%, #8d8983 55%, #34312e 100%)",
    scalePill: "SCALE: CERES | MAIN ASTEROID BELT (2.77 AU)"
  },
  haumea: {
    key: "haumea",
    meshName: "Body_Haumea",
    title: "HAUMEA",
    subtitle: "DWARF PLANET • RINGED",
    compareLeftLabel: "HAUMEA\n(0.13×)",
    compareLeftKey: "pluto",
    compareLeftRatio: 0.26,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "DISTANCE", value: "43.1 AU" },
      { label: "DAY LENGTH", value: "3.9 HR" },
      { label: "MOONS", value: "2" },
      { label: "RING", value: "YES (70 km)" }
    ],
    composition: [
      { label: "ROCK CORE 80%", percent: 80, color: "#989ea8" },
      { label: "WATER ICE 20%", percent: 20, color: "#dce8f4" }
    ],
    caption: "Fast-spinning egg-shaped icy dwarf planet with a narrow outer ring.",
    axialTiltDeg: 28,
    dotGradient: "radial-gradient(circle at 35% 32%, #f4f7fa 0%, #aeb6c2 60%, #414854 100%)",
    scalePill: "SCALE: HAUMEA | KUIPER BELT (43.1 AU)",
    hasRing: true,
    ringColor: "#cbd8e6"
  },
  eris: {
    key: "eris",
    meshName: "Body_Eris",
    title: "ERIS",
    subtitle: "DWARF PLANET • SCATTERED DISC",
    compareLeftLabel: "ERIS\n(0.18×)",
    compareLeftKey: "pluto",
    compareLeftRatio: 0.28,
    compareRightLabel: "EARTH",
    compareRightKey: "earth",
    compareRightRatio: 0.72,
    metrics: [
      { label: "DISTANCE", value: "67.8 AU" },
      { label: "ORBITAL PERIOD", value: "559 YR" },
      { label: "MOONS", value: "1 (DYSNOMIA)" },
      { label: "SURFACE TEMP", value: "-243°C" }
    ],
    composition: [
      { label: "ROCK CORE 84%", percent: 84, color: "#8c929e" },
      { label: "METHANE ICE 16%", percent: 16, color: "#d8e2ee" }
    ],
    caption: "Most massive known dwarf planet, orbiting far beyond Pluto on a tilted track.",
    axialTiltDeg: 78,
    dotGradient: "radial-gradient(circle at 35% 32%, #f0f4f8 0%, #a2abb8 60%, #3a404c 100%)",
    scalePill: "SCALE: ERIS | SCATTERED DISC (67.8 AU)"
  },
  voyager1: {
    key: "voyager1",
    meshName: "Probe_Voyager1",
    title: "VOYAGER 1",
    subtitle: "INTERSTELLAR SPACECRAFT • NASA",
    compareLeftLabel: "DISH\n(3.7 m)",
    compareLeftKey: "mercury",
    compareLeftRatio: 0.22,
    compareRightLabel: "LAUNCHED\n1977",
    compareRightKey: "earth",
    compareRightRatio: 0.68,
    metrics: [
      { label: "DISTANCE", value: "165+ AU" },
      { label: "SPEED", value: "17.0 km/s" },
      { label: "LAUNCHED", value: "SEP 1977" },
      { label: "PAYLOAD", value: "GOLDEN DISC" }
    ],
    composition: [
      { label: "ANTENNA / AL 68%", percent: 68, color: "#dce2e8" },
      { label: "GOLD FOIL / Ti 32%", percent: 32, color: "#d6ad4c" }
    ],
    caption: "Humanity's farthest spacecraft, carrying the Golden Record into interstellar space.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 38% 35%, #fff0c2 0%, #d4a646 58%, #3c2f18 100%)",
    scalePill: "SCALE: VOYAGER 1 | INTERSTELLAR SPACE"
  },
  jwst: {
    key: "jwst",
    meshName: "Probe_JWST",
    title: "JAMES WEBB (L2)",
    subtitle: "SPACE TELESCOPE • SUN–EARTH L2",
    compareLeftLabel: "MIRROR\n(6.5 m)",
    compareLeftKey: "sun",
    compareLeftRatio: 0.30,
    compareRightLabel: "SHIELD\n(21×14 m)",
    compareRightKey: "earth",
    compareRightRatio: 0.66,
    metrics: [
      { label: "LOCATION", value: "L2 HALO" },
      { label: "FROM EARTH", value: "1.5M km" },
      { label: "LAUNCHED", value: "DEC 2021" },
      { label: "SPECTRUM", value: "NEAR/MID IR" }
    ],
    composition: [
      { label: "GOLD-COATED Be 62%", percent: 62, color: "#e6b84c" },
      { label: "KAPTON SHIELD 38%", percent: 38, color: "#b6c2d6" }
    ],
    caption: "Orbiting Sun–Earth Lagrange point L2 behind Earth, shielded from solar heat.",
    axialTiltDeg: 0,
    dotGradient: "radial-gradient(circle at 38% 35%, #fff4b8 0%, #e0ab3c 55%, #4a3714 100%)",
    scalePill: "SCALE: JWST | SUN–EARTH L2 HALO ORBIT"
  }
};

export interface HeroPlacement {
  angleRad: number; // angle on orbit circle matching Reference Images 1 & 4
  orbitRadius: number; // visual spaced orbit radius inside Solar System frame
  radius: number; // visual radius for crystal-clear readability
  inclination: number;
}

/**
 * Realistic proportional astronomical distances (1 AU = 11.5 scene units):
 * - Mercury:  0.39 AU ->   4.5
 * - Venus:    0.72 AU ->   8.3
 * - Earth:    1.00 AU ->  11.5
 * - Mars:     1.52 AU ->  17.5
 * - Belt:     2.2-3.3 ->  25.3 - 38.0
 * - Jupiter:  5.20 AU ->  59.8
 * - Saturn:   9.54 AU -> 109.7
 * - Uranus:  19.20 AU -> 220.8
 * - Neptune: 30.10 AU -> 346.2
 * Planet radii follow true relative hierarchy (Jupiter > Saturn > Uranus ≈ Neptune > Earth ≈ Venus > Mars > Mercury)
 * with modest visibility boost so planets stay crisp without collapsing inner orbits.
 */
export const HERO_ORBIT_LAYOUT: Record<string, HeroPlacement> = {
  Mercury: { angleRad: 3.55, orbitRadius: 4.5, radius: 0.40, inclination: 0.12 },
  Venus: { angleRad: 2.86, orbitRadius: 8.3, radius: 0.78, inclination: 0.06 },
  Earth: { angleRad: 2.24, orbitRadius: 11.5, radius: 0.84, inclination: 0.01 },
  Mars: { angleRad: 1.48, orbitRadius: 17.5, radius: 0.56, inclination: 0.03 },
  Jupiter: { angleRad: -0.62, orbitRadius: 59.8, radius: 3.10, inclination: 0.02 },
  Saturn: { angleRad: -0.06, orbitRadius: 109.7, radius: 2.60, inclination: 0.04 },
  Uranus: { angleRad: -0.34, orbitRadius: 220.8, radius: 1.48, inclination: 0.02 },
  Neptune: { angleRad: 0.12, orbitRadius: 346.2, radius: 1.42, inclination: 0.03 },
  Pluto: { angleRad: -0.58, orbitRadius: 378.0, radius: 0.34, inclination: 0.24 }
};
