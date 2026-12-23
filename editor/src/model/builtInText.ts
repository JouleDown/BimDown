/**
 * Chinese for the texts the app itself writes into a project: descriptions and
 * layer names of the starter types, and the names in the example buildings.
 * Files keep the original text; displayNames.ts looks it up when showing it.
 */

/** Descriptions and layer names of the starter types (model/types/starterFiles.mjs). */
export const STARTER_ZH: Record<string, string> = {
  'European I-beam': '欧标工字钢',
  'Glued laminated timber': '胶合木',
  'Suspended plasterboard ceiling': '石膏板吊顶',
  'Mineral fibre lay-in tiles': '矿棉板明架吊顶',
  'European wide-flange section': '欧标宽翼缘型钢',
  'Aluminium stick system with double-glazed panels': '铝合金构件式幕墙，中空玻璃',
  'Flush timber door': '平板木门',
  'Accessible flush timber door': '无障碍平板木门',
  'Pair of flush timber leaves': '双扇平板木门',
  'Insulated entrance door': '保温入户门',
  'Double-glazed aluminium patio door': '铝合金中空玻璃推拉门',
  'Isolated pad footing': '独立基础',
  'Continuous wall footing': '墙下条形基础',
  'Bored cast-in-place pile': '钻孔灌注桩',
  'Pile cap': '承台',
  'Office desk': '办公桌',
  'Compact office desk': '小办公桌',
  'Swivel task chair': '转椅',
  'Rectangular meeting table': '长方形会议桌',
  'Double bed': '双人床',
  'Single bed': '单人床',
  'Three-seat sofa': '三人沙发',
  'Hinged-door wardrobe': '平开门衣柜',
  'Kitchen base cabinet': '厨房地柜',
  'Single-door refrigerator': '单门冰箱',
  'Round steel top rail on square balusters': '圆钢扶手，方钢立杆',
  'Guard for landings and slab edges': '平台和板边护栏',
  'Glass panels under a steel top rail': '玻璃栏板，钢扶手',
  'Timber rail on timber balusters': '木扶手，木立杆',
  'Warm flat roof: waterproofing on PIR insulation on a concrete deck with plaster soffit': '平屋面：防水卷材、PIR 保温、混凝土板、板底抹灰',
  'Clay tiles on battens over timber rafters filled with mineral wool': '陶瓦、挂瓦条、木椽内填岩棉',
  'Plain concrete slab': '混凝土楼板',
  'Ceramic tile on cement screed on a concrete slab': '混凝土楼板上水泥砂浆找平，铺地砖',
  'Screed on XPS insulation and damp-proof membrane on a concrete slab': '混凝土板上防潮膜、XPS 保温、找平层',
  'Plain cast-in-place concrete wall': '现浇混凝土墙',
  'Render on EPS insulation on a concrete core with interior plaster': '混凝土墙，外贴 EPS 保温和抹面，内抹灰',
  'Brick outer leaf; ventilated cavity; mineral wool; brick inner leaf; plaster': '外叶砖、通风空腔、岩棉、内叶砖、抹灰',
  'Fibre-cement cladding on battens; insulated timber studs; gypsum board': '龙骨挂纤维水泥板、保温木龙骨、石膏板',
  'Gypsum board on both sides of steel studs with mineral wool': '轻钢龙骨内填岩棉，两面石膏板',
  'Brick or block wall plastered on both sides': '砖或砌块墙，两面抹灰',
  'Structural or core concrete wall': '结构墙或核心筒混凝土墙',
  'Double-glazed aluminium casement': '铝合金中空玻璃平开窗',
  'Double-glazed fixed light': '中空玻璃固定窗',
  'Double-glazed aluminium slider': '铝合金中空玻璃推拉窗',
  'Triple-glazed PVC tilt-and-turn': '塑钢三玻内开内倒窗',
  // Layers
  'Reinforced concrete': '钢筋混凝土',
  'Exterior render': '外墙抹面',
  'EPS 100': 'EPS 100',
  'Gypsum plaster': '石膏抹灰',
  'Facing brick': '清水砖',
  'Ventilated cavity': '通风空腔',
  'Mineral wool': '岩棉',
  'Brick inner leaf': '内叶砖墙',
  'Fibre-cement cladding': '纤维水泥板',
  'Battens and ventilation': '挂瓦条和通风层',
  'Timber studs with mineral wool': '木龙骨填岩棉',
  'Gypsum board': '石膏板',
  'Steel studs with mineral wool': '轻钢龙骨填岩棉',
  'Brick': '砖',
  'Ceramic tile': '地砖',
  'Cement screed': '水泥砂浆找平',
  'XPS': 'XPS',
  'Damp-proof membrane': '防潮膜',
  'Waterproofing membrane': '防水卷材',
  'PIR': 'PIR',
  'Clay tiles': '陶瓦',
  'Rafters with mineral wool': '木椽填岩棉',
  'Mineral fibre tile': '矿棉板',
};

/** The example buildings, by the `source` their project_metadata.json carries. */
export const EXAMPLE_SOURCE = /^(IFC \((DigitalHub_FM-ARC|Duplex_A_)|BimDown example\b)/;

/** Whole names in the example buildings (rooms, levels, systems). */
const EXAMPLE_ZH: Record<string, string> = {
  // Generated office and plant room
  'Open Office West': '开放办公区（西）', 'Open Office East': '开放办公区（东）', 'Open Office': '开放办公区',
  'Lobby': '门厅', 'Corridor': '走廊', 'Pantry': '茶水间', 'WC Men': '男卫生间', 'WC Women': '女卫生间',
  'IT / Electrical': '弱电 / 配电间', 'Training Room': '培训室', 'Print / Store': '打印 / 储藏', 'Meeting Room': '会议室',
  'Plant Room': '机房', 'Reception': '接待',
  'Supply Air': '送风', 'Return Air': '回风', 'Outdoor Air': '新风',
  // Project names
  'Duplex Apartment': '双拼住宅', 'DigitalHub (RWTH Aachen)': 'DigitalHub 办公楼（亚琛工业大学）',
  // Duplex
  'Roof': '屋顶', 'Foyer': '门厅', 'Stair': '楼梯间', 'Room': '房间', 'Living Room': '客厅', 'Kitchen': '厨房', 'Hallway': '过道', 'Utility': '设备间',
  'T/FDN': '基础顶', 'Domestic Cold Water System Separator': '生活给水隔断器', 'Hydronic System Separator': '水暖隔断器',
  'Condensation Line': '冷凝水',
  // DigitalHub (German)
  'Fluchtflur West': '疏散走道（西）', 'Fluchtflur Ost': '疏散走道（东）', 'Aufzug West': '电梯（西）', 'Aufzug Ost': '电梯（东）',
  'Open Workspace EG': '开放工作区', 'VR/AR LAB': 'VR/AR 实验室', 'Veranstaltungsraum': '活动厅', 'Cafeteria': '咖啡厅', 'Küche': '厨房',
  'Eingangsbereich / Flur': '入口 / 走廊', 'Seminarraum': '研讨室', 'Seminarraum Groß - teilbar': '大研讨室（可分隔）',
  'RLT-Raum': '通风机房', 'Hausanschluss': '进户管线间', 'Wasser-/Gasverteilung': '水 / 燃气分配间', 'Heizzentrale': '供热机房',
  'NSHV': '低压配电室', 'Putzmittel': '清洁间', 'BMZ': '火灾报警控制室',
  'B01_OKRD': '地下 1 层', 'E00_OKRD': '首层', 'E01_OKRD': '2 层',
  'V_Abluft': '回风', 'V_Aussenluft': '新风', 'V_Zuluft': '送风', 'V_Fortluft': '排风',
};

const SIDE: Record<string, string> = { West: '西', Ost: '东' };
const FLOOR: Record<string, string> = { UG: '地下', EG: '首层', OG: '2 层' };
const PIPES: Record<string, string> = {
  'Domestic Cold Water': '生活给水', 'Domestic Hot Water': '生活热水', 'Domestic Hot Water Return': '生活热水回水',
  'Hydronic Supply In': '供水进', 'Hydronic Supply Out': '供水出', 'Hydronic Supply': '供水',
  'Hydronic Return': '回水', 'Hydronic Return In': '回水进', 'Hydronic Return Out': '回水出',
  'Sanitary': '污水', 'Vent': '通气', 'Storm Drain': '雨水', 'Gas': '燃气', 'Natural Gas': '燃气', 'Mechanical Exhaust Air': '机械排风',
  'Supply Air': '送风', 'Return Air': '回风', 'Exhaust Air': '排风', 'Condensate Drain': '冷凝水', 'Condensation Line': '冷凝水',
};

/** Numbered and composed names. */
const PATTERNS: [RegExp, (m: RegExpExecArray) => string | undefined][] = [
  [/^Meeting Room (\d+)$/, m => `会议室 ${m[1]}`],
  [/^Office (\d+)$/, m => `办公室 ${m[1]}`],
  [/^Stair (\d+)$/, m => `楼梯 ${m[1]}`],
  [/^Bathroom (\d+)$/, m => `卫生间 ${m[1]}`],
  [/^Bedroom (\d+)$/, m => `卧室 ${m[1]}`],
  [/^Gruppenbüro (\d+)$/, m => `小组办公室 ${m[1]}`],
  [/^Konferenzraum (\d+)$/, m => `会议室 ${m[1]}`],
  [/^Open Workspace (\d+)$/, m => `开放工作区 ${m[1]}`],
  [/^Offene Lounge (\d+)$/, m => `休息区 ${m[1]}`],
  [/^Lager ?(\d+)$/, m => `储藏 ${m[1]}`],
  [/^Schacht (West|Ost) (\d+)$/, m => `竖井（${SIDE[m[1]]}）${m[2]}`],
  [/^Treppenhaus (West|Ost) - (UG|EG|OG)$/, m => `楼梯间（${SIDE[m[1]]}），${FLOOR[m[2]]}`],
  [/^WC (Damen|Herren) (West|Ost)(?: -)? (EG|OG)$/, m => `${m[1] === 'Damen' ? '女' : '男'}卫生间（${SIDE[m[2]]}）`],
  [/^Flur - (UG|EG|OG)$/, () => '走廊'],
  [/^Unit ([AB]) (.+)$/, m => PIPES[m[2]] && `${m[1]} 户${PIPES[m[2]]}`],
];

/** A name of an example building in Chinese, undefined when it is not one of theirs. */
export function exampleZh(name: string): string | undefined {
  if (Object.prototype.hasOwnProperty.call(EXAMPLE_ZH, name)) return EXAMPLE_ZH[name];
  for (const [re, zh] of PATTERNS) {
    const m = re.exec(name);
    if (m) return zh(m);
  }
  return undefined;
}
