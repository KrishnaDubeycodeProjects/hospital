/**
 * Pure location hierarchy, sorting, filtering, and urgency-summary helpers
 * for the hierarchical household heatmap (Building -> Wing -> Floor -> Flat/House).
 */

export type HeatmapStatus = '7days' | '15days' | '30days' | 'visited' | 'noData';

export interface HeatmapLocationInput {
  id: number;
  houseNo: number;
  familyName: string;
  status: HeatmapStatus;
  villageName?: string;
  buildingName?: string;
  wing?: string;
  floor?: string;
  flatUnitNumber?: string;
  membersList?: { name: string }[];
}

export interface HeatmapStatusCounts {
  red: number;
  amber: number;
  green: number;
  neutral: number;
  total: number;
}

export interface FloorGroup<T extends HeatmapLocationInput> {
  floorKey: string;
  floorLabel: string;
  dots: T[];
}

export interface WingGroup<T extends HeatmapLocationInput> {
  wingKey: string;
  wingLabel: string;
  floors: FloorGroup<T>[];
  counts: HeatmapStatusCounts;
  total: number;
}

export interface BuildingGroup<T extends HeatmapLocationInput> {
  buildingKey: string;
  buildingLabel: string;
  isFallback: boolean;
  wings: WingGroup<T>[];
  counts: HeatmapStatusCounts;
  total: number;
}

export interface LocationFilterOptions {
  buildings: string[];
  wings: string[];
  floors: string[];
}

export const NO_WING_KEY = '__NO_WING__';
export const NO_FLOOR_KEY = '__NO_FLOOR__';

const padHouse = (n: number): string => (n < 10 ? `0${n}` : String(n));

const cleanStr = (v?: string | null): string => (v || '').trim();

/** Display label inside a tile: flatUnitNumber when available, else padded house number. */
export function formatTileLabel(dot: Pick<HeatmapLocationInput, 'flatUnitNumber' | 'houseNo'>): string {
  const flat = cleanStr(dot.flatUnitNumber);
  return flat || padHouse(dot.houseNo);
}

/**
 * Simplified building/cluster identification without address clutter or fabricated wings.
 * Examples:
 *  - wing="A", buildingName="161" -> "A Wing 161"
 *  - wing="", buildingName="Sai Krupa" -> "Sai Krupa"
 *  - wing="B", buildingName="B Wing 12" -> "B Wing 12" (avoids duplicating wing)
 */
export function formatBuildingLabel(input: {
  buildingName?: string | null;
  wing?: string | null;
  clusterName?: string | null;
  clusterType?: string | null;
}): string {
  const bldg = cleanStr(input.buildingName) || cleanStr(input.clusterName);
  const rawWing = cleanStr(input.wing);
  const wing = /^main$/i.test(rawWing) ? '' : rawWing;
  if (!bldg && !wing) return '';
  if (!wing) return bldg;
  if (!bldg) return /\bwing\b/i.test(wing) ? wing : `${wing} Wing`;
  const wingRe = new RegExp(`\\b${wing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*wing\\b|\\bwing\\s*${wing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  if (wingRe.test(bldg)) return bldg;
  if (/\bwing\b/i.test(wing)) return `${wing} ${bldg}`;
  return `${wing} Wing ${bldg}`;
}

/**
 * Checks whether a house/flat identifier already exists within the same area/cluster/building/wing/floor.
 * House numbers are NOT assumed to be globally unique across unrelated areas/clusters.
 */
export function isDuplicateHouseInScope(
  families: {
    id?: string;
    areaName?: string;
    villageName?: string;
    clusterName?: string;
    buildingId?: string;
    buildingName?: string;
    wing?: string;
    floor?: string;
    houseNumber?: number | string;
    flatUnitNumber?: string;
  }[],
  candidate: {
    id?: string;
    areaName?: string;
    villageName?: string;
    clusterName?: string;
    buildingId?: string;
    buildingName?: string;
    wing?: string;
    floor?: string;
    houseNumber?: number | string;
    flatUnitNumber?: string;
  }
): boolean {
  const normVal = (v?: string | number | null) => String(v ?? '').trim().toLowerCase();
  const cHouse = normVal(candidate.flatUnitNumber || candidate.houseNumber);
  if (!cHouse) return false;
  const cArea = normVal(candidate.areaName || candidate.villageName);
  const cCluster = normVal(candidate.buildingId || candidate.clusterName || candidate.buildingName);
  const cWing = normVal(candidate.wing);
  const cFloor = normVal(candidate.floor);

  return families.some((f) => {
    if (candidate.id && f.id === candidate.id) return false;
    const fHouse = normVal(f.flatUnitNumber || f.houseNumber);
    if (fHouse !== cHouse) return false;
    const fArea = normVal(f.areaName || f.villageName);
    const fCluster = normVal(f.buildingId || f.clusterName || f.buildingName);
    const fWing = normVal(f.wing);
    const fFloor = normVal(f.floor);
    return fArea === cArea && fCluster === cCluster && fWing === cWing && fFloor === cFloor;
  });
}

/** Concise breadcrumb string: Building • Wing • Floor • Flat/House. */
export function formatLocationBreadcrumb(
  dot: Pick<HeatmapLocationInput, 'buildingName' | 'wing' | 'floor' | 'flatUnitNumber' | 'houseNo' | 'villageName'>,
  labels: { wingPrefix: string; floorPrefix: string; flatPrefix: string; housePrefix: string }
): string {
  const parts: string[] = [];
  const bldg = cleanStr(dot.buildingName);
  const wing = cleanStr(dot.wing);
  const floor = cleanStr(dot.floor);
  const flat = cleanStr(dot.flatUnitNumber);

  if (bldg) parts.push(bldg);
  else if (cleanStr(dot.villageName)) parts.push(cleanStr(dot.villageName));

  if (wing) parts.push(`${labels.wingPrefix} ${wing}`);
  if (floor) parts.push(`${labels.floorPrefix} ${floor}`);
  if (flat) parts.push(`${labels.flatPrefix} ${flat}`);
  else parts.push(`${labels.housePrefix} ${padHouse(dot.houseNo)}`);

  return parts.join(' • ');
}

function floorSortRank(floorKey: string): [number, number, string] {
  if (floorKey === NO_FLOOR_KEY) return [2, 9999, ''];
  const lower = floorKey.toLowerCase();
  if (lower === 'ground' || lower === 'g' || lower === 'gf' || lower === '0') return [0, 0, lower];
  if (lower === 'basement' || lower === 'b' || lower === 'b1') return [0, -1, lower];
  const numMatch = lower.match(/-?\d+/);
  if (numMatch) return [0, parseInt(numMatch[0], 10), lower];
  return [1, 0, lower];
}

export function compareFloors(a: string, b: string): number {
  const [ga, na, sa] = floorSortRank(a);
  const [gb, nb, sb] = floorSortRank(b);
  if (ga !== gb) return ga - gb;
  if (na !== nb) return na - nb;
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

export function compareDotsInFloor<T extends HeatmapLocationInput>(a: T, b: T): number {
  const la = formatTileLabel(a);
  const lb = formatTileLabel(b);
  const cmp = la.localeCompare(lb, undefined, { numeric: true, sensitivity: 'base' });
  return cmp !== 0 ? cmp : a.houseNo - b.houseNo;
}

export function summarizeCounts<T extends Pick<HeatmapLocationInput, 'status'>>(items: T[]): HeatmapStatusCounts {
  const counts: HeatmapStatusCounts = { red: 0, amber: 0, green: 0, neutral: 0, total: items.length };
  for (const item of items) {
    if (item.status === '7days') counts.red += 1;
    else if (item.status === '15days') counts.amber += 1;
    else if (item.status === 'visited') counts.green += 1;
    else counts.neutral += 1;
  }
  return counts;
}

/** Extract cascading filter options (buildings -> wings -> floors) for the current dataset. */
export function getLocationFilterOptions<T extends HeatmapLocationInput>(
  dots: T[],
  selectedBuilding: string | null,
  selectedWing: string | null
): LocationFilterOptions {
  const buildingsSet = new Set<string>();
  const wingsSet = new Set<string>();
  const floorsSet = new Set<string>();

  for (const d of dots) {
    const b = cleanStr(d.buildingName);
    if (b) buildingsSet.add(b);
  }

  for (const d of dots) {
    const b = cleanStr(d.buildingName);
    if (selectedBuilding && b !== selectedBuilding) continue;
    const w = cleanStr(d.wing);
    if (w) wingsSet.add(w);
  }

  for (const d of dots) {
    const b = cleanStr(d.buildingName);
    const w = cleanStr(d.wing);
    if (selectedBuilding && b !== selectedBuilding) continue;
    if (selectedWing && w !== selectedWing) continue;
    const fl = cleanStr(d.floor);
    if (fl) floorsSet.add(fl);
  }

  return {
    buildings: Array.from(buildingsSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
    wings: Array.from(wingsSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
    floors: Array.from(floorsSet).sort(compareFloors),
  };
}

/** Match a dot against building, wing, floor filters and a free-text multi-token query. */
export function filterHeatmapDots<T extends HeatmapLocationInput>(
  dots: T[],
  filters: {
    building?: string | null;
    wing?: string | null;
    floor?: string | null;
    query?: string;
  }
): T[] {
  const q = cleanStr(filters.query).toLowerCase();
  return dots.filter((d) => {
    const b = cleanStr(d.buildingName);
    const w = cleanStr(d.wing);
    const fl = cleanStr(d.floor);

    if (filters.building && b !== filters.building) return false;
    if (filters.wing && w !== filters.wing) return false;
    if (filters.floor && fl !== filters.floor) return false;

    if (!q) return true;

    const exactFields = [
      w,
      fl,
      cleanStr(d.flatUnitNumber),
      String(d.houseNo),
      padHouse(d.houseNo),
    ]
      .filter(Boolean)
      .map((h) => h.toLowerCase());

    const haystacks = [
      b,
      w ? `wing ${w}` : '',
      fl ? `floor ${fl}` : '',
      cleanStr(d.flatUnitNumber),
      String(d.houseNo),
      padHouse(d.houseNo),
      cleanStr(d.familyName),
      cleanStr(d.villageName),
      ...(d.membersList || []).map((m) => cleanStr(m.name)),
    ]
      .filter(Boolean)
      .map((h) => h.toLowerCase());

    const tokens = q.split(/\s+/).filter(Boolean);
    return tokens.every((tok) => {
      if (tok.length <= 1) {
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const wordRe = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
        return exactFields.some((f) => f === tok) || haystacks.some((h) => wordRe.test(h));
      }
      return haystacks.some((h) => h.includes(tok));
    });
  });
}

/** Group dots into Building -> Wing -> Floor -> sorted Flat/House tiles. */
export function buildLocationHierarchy<T extends HeatmapLocationInput>(
  dots: T[],
  labels: {
    fallbackBuilding: string;
    wingPrefix: string;
    generalWing: string;
    floorPrefix: string;
    groundFloor: string;
    otherFloor: string;
  }
): BuildingGroup<T>[] {
  const buildingMap = new Map<string, { isFallback: boolean; label: string; dots: T[] }>();

  for (const dot of dots) {
    const bName = cleanStr(dot.buildingName);
    const isFallback = !bName;
    const key = bName || (cleanStr(dot.villageName) ? `__FALLBACK__:${cleanStr(dot.villageName)}` : '__FALLBACK__');
    const label = bName || cleanStr(dot.villageName) || labels.fallbackBuilding;
    const existing = buildingMap.get(key);
    if (existing) existing.dots.push(dot);
    else buildingMap.set(key, { isFallback, label, dots: [dot] });
  }

  const buildingEntries = Array.from(buildingMap.entries()).sort(([, a], [, b]) => {
    if (a.isFallback !== b.isFallback) return a.isFallback ? 1 : -1;
    return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
  });

  return buildingEntries.map(([bKey, bVal]) => {
    const wingMap = new Map<string, T[]>();
    for (const d of bVal.dots) {
      const w = cleanStr(d.wing) || NO_WING_KEY;
      const list = wingMap.get(w);
      if (list) list.push(d);
      else wingMap.set(w, [d]);
    }

    const wingEntries = Array.from(wingMap.entries()).sort(([ka], [kb]) => {
      if (ka === NO_WING_KEY && kb !== NO_WING_KEY) return 1;
      if (kb === NO_WING_KEY && ka !== NO_WING_KEY) return -1;
      return ka.localeCompare(kb, undefined, { numeric: true, sensitivity: 'base' });
    });

    const wings: WingGroup<T>[] = wingEntries.map(([wKey, wDots]) => {
      const floorMap = new Map<string, T[]>();
      for (const d of wDots) {
        const fl = cleanStr(d.floor) || NO_FLOOR_KEY;
        const list = floorMap.get(fl);
        if (list) list.push(d);
        else floorMap.set(fl, [d]);
      }

      const floors: FloorGroup<T>[] = Array.from(floorMap.entries())
        .sort(([fa], [fb]) => compareFloors(fa, fb))
        .map(([fKey, fDots]) => {
          let floorLabel: string;
          if (fKey === NO_FLOOR_KEY) {
            floorLabel = labels.otherFloor;
          } else if (fKey.toLowerCase() === 'ground' || fKey === '0' || fKey.toLowerCase() === 'g') {
            floorLabel = labels.groundFloor;
          } else {
            floorLabel = `${labels.floorPrefix} ${fKey}`;
          }
          return {
            floorKey: fKey,
            floorLabel,
            dots: [...fDots].sort(compareDotsInFloor),
          };
        });

      const wingLabel = wKey === NO_WING_KEY ? labels.generalWing : `${labels.wingPrefix} ${wKey}`;
      return {
        wingKey: wKey,
        wingLabel,
        floors,
        counts: summarizeCounts(wDots),
        total: wDots.length,
      };
    });

    return {
      buildingKey: bKey,
      buildingLabel: bVal.label,
      isFallback: bVal.isFallback,
      wings,
      counts: summarizeCounts(bVal.dots),
      total: bVal.dots.length,
    };
  });
}
